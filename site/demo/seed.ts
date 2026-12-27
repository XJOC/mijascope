import type { DashboardView, Folder, Project, Question, User, Widget, WrittenRole } from '../src/api/types';
import type { TrashItem } from '../src/api/trash';
import { identity, settings } from '../demo/api';
import { database, labels } from '../demo/data';
import { questions } from '../demo/questions';
import { ar, boards } from '../demo/store';
import { quote } from './sql';

const channel = ' [[AND channel IN ({{channel}})]]';
function sample(card: Widget) {
  const config = card.visual_config;
  const x = quote(config.x ?? (ar ? 'الشهر' : 'Month'));
  const source = quote(ar ? 'القناة' : 'Channel');
  const amount = quote(config.y[0] ?? (ar ? 'الطلبات' : 'Orders'));
  const metric = ['amount', 'orders', 'new_customers', 'returns'][card.dashboard_id === 1 ? card.position : card.dashboard_id - 1];
  const split = config.col_col ? ', channel AS ' + source : '';
  const group = config.col_col ? ', channel' : '';
  if (card.id === 14 || card.id === 15) {
    const col = card.id === 14 ? 'day' : 'city';
    const rows = 'SELECT day AS ' + quote(ar ? 'التاريخ' : 'Date') + ', city AS ' + quote(ar ? 'المدينة' : 'City') +
      ', channel AS ' + source + ', amount AS ' + quote(ar ? 'المبيعات (ريال)' : 'Sales ($)');
    return {
      sql_query: 'SELECT ' + col + ' AS ' + x + split + ', SUM(amount) AS ' + amount +
        '\nFROM daily_sales\nWHERE 1=1' + channel + '\nGROUP BY ' + col + group + '\nORDER BY ' + (col === 'city' ? 'SUM(amount) DESC' : 'day'),
      rows_sql: rows + '\nFROM daily_sales WHERE ' + col + ' = {{value}}' + channel + ' [[AND channel = {{split}}]]',
    };
  }
  const label = card.chart_type === 'table' ? quote(card.dashboard_id === 2 ? (ar ? 'الطلبات' : 'Orders') : (ar ? 'عملاء جدد' : 'New customers')) : amount;
  return {
    sql_query: 'SELECT month AS ' + x + split + ', SUM(' + metric + ') AS ' + label +
      '\nFROM monthly_metrics\nWHERE 1=1' + channel + '\nGROUP BY month' + group + '\nORDER BY month',
    rows_sql: card.rows ? 'SELECT month AS ' + x + ', channel AS ' + source + ', ' + metric + ' AS ' + label +
      ' FROM monthly_metrics WHERE month = {{value}}' + channel + ' [[AND channel = {{split}}]]' : null,
  };
}

export function initial() {
  const projects: Project[] = [{
    id: 1, name: database.name, slug: 'store', kind: 'sqlite', db_name: 'store', env_url_key: 'SAMPLE_STORE',
    connection: null, max_connections: 1, max_rows: 10000, max_bytes: 2097152, query_timeout_ms: 5000, is_active: true,
  }];
  const folders: Folder[] = [
    { id: 1, name: ar ? 'متجر تجريبي' : 'Demo store', parent_id: null, sort_order: 0 },
    { id: 2, name: ar ? 'المبيعات' : 'Sales', parent_id: 1, sort_order: 0 },
    { id: 3, name: ar ? 'العمليات' : 'Operations', parent_id: 1, sort_order: 1 },
  ];
  const users: User[] = ['Sara', 'Omar', 'Nora'].map((name, i) => ({
    id: i + 1, name: ar ? ['سارة', 'عمر', 'نورة'][i] ?? name : name, email: name.toLowerCase() + '@example.invalid',
    role: i ? 'viewer' : 'admin', role_id: i ? 2 : 1, is_active: true, is_linked: false, has_password: false, joined_by_sign_in: false,
  }));
  const roles: WrittenRole[] = [
    { id: 1, name: ar ? 'مدير' : 'Administrator', is_admin: true, folders: [], databases: [], users: 1 },
    { id: 2, name: ar ? 'قارئ' : 'Reader', is_admin: false, folders: [{ folder_id: 1, can_build: false }],
      databases: [{ project_id: 1, field_scope: 'all' }], users: 2 },
  ];
  const dashboards: DashboardView[] = boards.map(board => ({
    ...board, can_build: true, widgets: board.widgets.map(w => ({ ...w, ...sample(w), builder: null })),
  }));
  const saved: Question[] = questions.map(q => ({ ...q.detail, ...sample(q.card), builder: null, can_build: true }));
  return structuredClone({
    next: 100, identity, settings, projects, labels, folders, users, roles, dashboards, saved, favorites: [1],
    trash: [] as TrashItem[], updated: {} as Record<string, string>,
  });
}
