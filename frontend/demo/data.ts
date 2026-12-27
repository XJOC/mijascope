import type { ProjectLabels, TableLabels } from '../src/api/builder';
import type { Cell, QueryResult, Schema, SchemaRelation, SchemaTable, WorkspaceDatabase } from '../src/api/types';
import { readTableState } from '../src/features/explorer/tableState';
import { ar, channels, cities, monthName, months, sales } from './store';

export const database: WorkspaceDatabase = {
  id: 1, name: ar ? 'بيانات المتجر التجريبي' : 'Sample store data', kind: 'sqlite', is_active: true, field_scope: 'all',
};

type Field = [name: string, label: string, type: string, reference?: string];
interface Table {
  schema: SchemaTable;
  labels: TableLabels;
  rows: Cell[][];
}

function table(name: string, label: string, fields: Field[], rows: Cell[][]): Table {
  const relations: SchemaRelation[] = [];
  const columns = fields.map(([key, , type, reference]) => {
    if (reference) relations.push({ column: key, ref_table: reference, ref_column: key });
    return { name: key, type, primary_key: key === 'id' || (name === 'cities' && key === 'city') || (name === 'channels' && key === 'channel') };
  });
  return {
    schema: { name, approx_rows: rows.length, columns, relations },
    labels: { name, label, columns: fields.map(([key, title]) => ({ name: key, label: title })) },
    rows,
  };
}

// Allocate November's orders by cumulative channel sales. Rounding the running
// totals keeps both the count and the sum exact down to each city and day.
function orders(): Cell[][] {
  const totals = months.at(-1) ?? [];
  const running = channels.map(() => ({ amount: 0, count: 0 }));
  const sequence: { day: string; city: string; channel: string; value: number; time: number }[] = [];
  for (const sale of sales) {
    const index = channels.indexOf(sale.channel);
    const progress = running[index];
    const [amount, count] = totals[index] ?? [];
    if (!progress || !amount || !count) continue;
    progress.amount += sale.value;
    const end = Math.round(progress.amount * count / amount);
    const size = end - progress.count;
    let remaining = sale.value;
    for (let i = size; i > 0; i--) {
      const weight = 0.55 + (sequence.length * 37 % 91) / 100;
      const value = i === 1 ? remaining : Math.round(remaining / i * weight);
      // Interleave cities in each day so adjacent orders need not share a channel.
      sequence.push({ ...sale, value, time: (i - 0.5) / size });
      remaining -= value;
    }
    progress.count = end;
  }
  sequence.sort((a, b) => a.day.localeCompare(b.day) || a.time - b.time);
  return sequence.map((s, i) => [10001 + i, s.day, s.city, s.channel, s.value]);
}

const day: Field = ['day', ar ? 'التاريخ' : 'Date', 'date'];
const city: Field = ['city', ar ? 'المدينة' : 'City', 'text', 'cities'];
const channel: Field = ['channel', ar ? 'القناة' : 'Channel', 'text', 'channels'];
const amount: Field = ['amount', ar ? 'المبيعات (ريال)' : 'Sales ($)', 'integer'];
const novemberSales: Field = ['amount', ar ? 'مبيعات نوفمبر (ريال)' : 'November sales ($)', 'integer'];
const tables = [
  table('orders', ar ? 'طلبات نوفمبر' : 'November orders', [
    ['id', ar ? 'رقم الطلب' : 'Order ID', 'integer'], day, city, channel, amount,
  ], orders()),
  table('daily_sales', ar ? 'مبيعات نوفمبر اليومية' : 'Daily sales in November', [day, city, channel, amount],
    sales.map(s => [s.day, s.city, s.channel, s.value])),
  table('monthly_metrics', ar ? 'المؤشرات الشهرية' : 'Monthly metrics', [
    ['month', ar ? 'الشهر' : 'Month', 'text'], channel, amount,
    ['orders', ar ? 'الطلبات' : 'Orders', 'integer'],
    ['new_customers', ar ? 'عملاء جدد' : 'New customers', 'integer'],
    ['returns', ar ? 'المرتجعات' : 'Returns', 'integer'],
  ], months.flatMap((group, i) => group.map((metrics, j) => [monthName(i), channels[j] ?? '', ...metrics]))),
  table('cities', ar ? 'المدن' : 'Cities', [
    ['city', city[1], 'text'], novemberSales,
  ], cities.map(name => [name, sales.reduce((sum, s) => s.city === name ? sum + s.value : sum, 0)])),
  table('channels', ar ? 'قنوات البيع' : 'Sales channels', [
    ['channel', channel[1], 'text'], novemberSales,
  ], channels.map(name => [name, sales.reduce((sum, s) => s.channel === name ? sum + s.value : sum, 0)])),
];

export const schema: Schema = { tables: tables.map(t => t.schema) };
export const labels: ProjectLabels = { tables: tables.map(t => t.labels) };

function compare(a: Cell, b: Cell) {
  return typeof a === 'number' && typeof b === 'number' ? a - b : String(a).localeCompare(String(b), ar ? 'ar' : 'en');
}

export function tableRows(name: string, params: URLSearchParams, file: boolean) {
  const source = tables.find(t => t.schema.name === name);
  if (!source) return null;
  const columns = source.schema.columns.map(c => c.name);
  const { page, perPage, filter, search, sort } = readTableState(params, new Set(columns));
  const needle = search?.text.toLowerCase() ?? '';
  const rows = source.rows.filter(row => {
    if (filter && String(row[columns.indexOf(filter.column)]) !== filter.value) return false;
    return !search || String(row[columns.indexOf(search.column)]).toLowerCase().includes(needle);
  });
  if (sort) {
    const at = columns.indexOf(sort.column);
    rows.sort((a, b) => compare(a[at] ?? null, b[at] ?? null) * (sort.dir === 'asc' ? 1 : -1));
  }
  const start = (page - 1) * perPage;
  const result: QueryResult = { columns, rows: file ? rows : rows.slice(start, start + perPage), truncated: false };
  return { result, hasNext: start + perPage < rows.length };
}
