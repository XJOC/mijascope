import type { DashboardView, FilterValues, QueryResult, RowsRequest, Widget } from '../src/api/types';
import { language } from '../src/i18n';

export const ar = language.code === 'ar';
const labels = new Map<string, string>();
function label(en: string, arabic: string) {
  const text = ar ? arabic : en;
  labels.set(ar ? en : arabic, text);
  return text;
}
export const channels = [label('App', 'التطبيق'), label('Website', 'الموقع'), label('Stores', 'الفروع')];
export const cities = [label('Riyadh', 'الرياض'), label('Jeddah', 'جدة'), label('Dammam', 'الدمام'), label('Makkah', 'مكة المكرمة'), label('Khobar', 'الخبر')];
const metrics = ar ? ['المبيعات', 'الطلبات', 'عملاء جدد', 'المرتجعات'] : ['Total sales', 'Orders', 'New customers', 'Returns'];
const period = label('Month', 'الشهر');
const date = label('Date', 'التاريخ');
const place = label('City', 'المدينة');
const source = label('Channel', 'القناة');
const amount = ar ? 'المبيعات' : 'Sales';

// The account menu can switch languages while a filtered board or a row link is open.
export function localizeRoute(hash: string) {
  const [path, query] = hash.split('?');
  if (!path || !query) return hash;
  const params = new URLSearchParams(query);
  for (const key of ['channel', 'col', 'value', 'split_col', 'split_value', 'filter_val', 'search']) {
    const translated = labels.get(params.get(key) ?? '');
    if (translated) params.set(key, translated);
  }
  return path + '?' + params.toString();
}

// The same simulated store as the release screenshots. June through November,
// each channel in order, with sales, orders, new customers and returns.
export const months = [
  [[445879, 2036, 277, 41], [303522, 1392, 188, 21], [213105, 965, 127, 5]],
  [[493826, 2251, 308, 36], [346225, 1572, 213, 24], [235769, 1072, 145, 3]],
  [[532878, 2413, 352, 45], [348190, 1610, 219, 24], [246550, 1113, 151, 1]],
  [[517491, 2337, 329, 46], [357195, 1628, 228, 18], [246909, 1125, 154, 2]],
  [[567778, 2582, 369, 49], [391885, 1784, 246, 39], [269815, 1230, 167, 4]],
  [[626813, 2840, 396, 43], [429350, 1944, 274, 23], [296902, 1348, 185, 7]],
];

// November, one day per line. Each city has three channel amounts.
const november = [
  [7355, 5040, 3371, 5035, 3853, 2300, 2620, 1739, 1421, 1889, 1218, 788, 1001, 973, 598],
  [9160, 6720, 4565, 4904, 2885, 2307, 3451, 1951, 1358, 2355, 1587, 928, 963, 658, 483],
  [8126, 6403, 3453, 5688, 4035, 2112, 2843, 2120, 1587, 1715, 1433, 927, 1139, 625, 483],
  [7673, 6249, 4467, 4938, 3478, 1786, 2690, 2126, 1395, 2005, 1221, 1019, 864, 654, 681],
  [10563, 6569, 3767, 4804, 4437, 2571, 3678, 2385, 2144, 2282, 1542, 1115, 995, 839, 439],
  [9994, 6668, 5399, 5107, 4086, 2412, 3524, 2569, 1675, 2592, 1947, 1177, 1556, 928, 627],
  [8159, 5460, 3464, 5802, 4162, 2707, 3578, 2291, 1456, 2173, 1591, 1135, 1164, 714, 668],
  [8264, 5592, 4451, 4336, 2794, 1905, 2770, 2218, 1529, 2037, 1422, 896, 981, 692, 429],
  [6670, 6234, 3332, 4662, 3043, 1915, 3406, 2162, 1419, 2353, 1493, 1047, 1194, 662, 691],
  [7819, 5029, 4788, 4705, 3590, 2146, 2623, 2393, 1834, 1581, 1418, 941, 1194, 944, 726],
  [8015, 4940, 3552, 4543, 3120, 2787, 2466, 1886, 1672, 2502, 1352, 785, 1225, 897, 425],
  [9899, 7283, 4602, 5298, 4164, 2599, 3550, 2613, 1526, 2272, 1714, 1207, 1376, 974, 650],
  [10635, 8210, 4964, 5061, 4529, 3324, 4016, 2826, 1868, 2866, 1803, 1157, 1287, 1032, 613],
  [8326, 4912, 3993, 5106, 3825, 2023, 3088, 1917, 1725, 1923, 1592, 1000, 1187, 651, 695],
  [8651, 5302, 4420, 4734, 4348, 2454, 3147, 1916, 1469, 1998, 1858, 1088, 1046, 700, 422],
  [8130, 4887, 4333, 4736, 3521, 2018, 3833, 1953, 1366, 2038, 1522, 789, 1089, 593, 592],
  [6569, 5005, 4510, 5055, 3526, 2279, 3655, 1964, 1227, 2048, 1576, 819, 1215, 589, 717],
  [7869, 5385, 4443, 5720, 3737, 2148, 2966, 1994, 1431, 1948, 1693, 840, 1194, 948, 418],
  [7762, 5890, 4366, 6857, 4758, 2516, 3846, 3173, 1628, 2732, 1843, 1124, 1609, 983, 628],
  [10321, 6938, 4361, 6102, 4095, 3461, 3739, 2168, 1691, 3164, 1968, 1195, 1514, 953, 726],
  [8959, 4791, 4180, 5775, 4051, 2047, 3349, 2517, 1418, 2444, 1691, 785, 1015, 791, 628],
  [9767, 5855, 3310, 5344, 3118, 2420, 2856, 2166, 1209, 2156, 1526, 1168, 1125, 972, 466],
  [7693, 5423, 4608, 4599, 3869, 2399, 3976, 2490, 1667, 1808, 1705, 1136, 1008, 792, 689],
  [8795, 5022, 4286, 4802, 3178, 2059, 3836, 2056, 1592, 2670, 1939, 931, 1068, 653, 647],
  [8896, 5324, 3487, 4938, 3463, 2408, 3155, 2587, 1859, 1625, 1386, 1009, 1310, 830, 723],
  [9941, 8262, 5774, 7513, 4357, 3188, 4093, 2789, 1773, 2926, 1437, 1391, 1564, 1048, 602],
  [11650, 5990, 5186, 6197, 4566, 2393, 3805, 2754, 1864, 3128, 1573, 1561, 1378, 1158, 680],
  [8381, 5098, 3707, 5314, 4166, 2583, 2889, 2520, 1209, 2314, 1223, 847, 1152, 603, 658],
  [10083, 4661, 4300, 6093, 3381, 2793, 3138, 2359, 1708, 1725, 1668, 1058, 1051, 879, 666],
  [10358, 5676, 4332, 4999, 3897, 2471, 3336, 2140, 1795, 2651, 1371, 1125, 1257, 711, 627],
];

export const monthName = (i: number) => '2026-' + String(i + 6).padStart(2, '0');
export const sales = november.flatMap((line, index) => line.map((value, i) => ({
  day: '2026-11-' + String(index + 1).padStart(2, '0'),
  city: cities[Math.floor(i / channels.length)] ?? '',
  channel: channels[i % channels.length] ?? '',
  value,
})));

const boardNames = ar ? ['أداء المبيعات', 'الطلبات الشهرية', 'العملاء'] : ['Sales overview', 'Monthly orders', 'Customers'];
const channelFilter = { name: 'channel', kind: 'text' as const, label: source, multiple: false, allowed_values: channels };

function widgets(id: number): Widget[] {
  const list: Widget[] = [];
  function add(title: string, chart_type: Widget['chart_type'], visual_config: Widget['visual_config'], width: number) {
    const position = list.length;
    const cardId = id * 10 + position;
    const rows = chart_type === 'bar' || chart_type === 'hbar' || chart_type === 'line';
    list.push({
      id: cardId, dashboard_id: id, tab_id: null, title, chart_type, visual_config,
      position, width, height: chart_type === 'kpi' ? 1 : 2, col: null, row: null, body: null, project_id: 1,
      rows, question: rows ? { id: cardId, open: true } : null,
    });
  }
  if (id === 1) {
    metrics.forEach((title, i) => add(title, 'kpi', {
      x: period, y: [title], money: i === 0 ? [title] : [], kpi_mode: 'series', better: i === 3 ? 'down' : 'up',
    }, 6));
    add(ar ? 'المبيعات اليومية' : 'Daily sales', 'bar', { x: date, y: [amount], col_col: source, money: [amount], stack: 'stacked' }, 16);
    add(ar ? 'المبيعات حسب المدينة' : 'Sales by city', 'hbar', { x: place, y: [amount], money: [amount] }, 8);
  } else {
    const title = metrics[id - 1] ?? '';
    add(title, 'line', { x: period, y: [title], col_col: source, money: [] }, 16);
    add(ar ? 'حسب الشهر' : 'By month', 'table', { x: null, y: [], money: [] }, 8);
  }
  return list;
}

export const boards: DashboardView[] = boardNames.map((title, i) => ({
  id: i + 1, folder_id: i === 1 ? 3 : 2, title, filters: [channelFilter], tabs: [], widgets: widgets(i + 1),
  description: i === 0 ? (ar ? 'نوفمبر 2026 · بيانات تجريبية' : 'November 2026 · Sample data')
    : (ar ? 'يونيو – نوفمبر 2026 · بيانات تجريبية' : 'June – November 2026 · Sample data'),
  can_build: false, lock: null, delete_lock: null, filters_locked: false,
}));

function result(columns: string[], rows: QueryResult['rows']): QueryResult {
  return { columns, rows, truncated: false };
}

function monthly(metric: number, selected?: string) {
  return months.map(group => group.map((row, i) => selected && channels[i] !== selected ? 0 : row[metric] ?? 0));
}

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

export function readCard(widget: Widget, filters: FilterValues, mark?: RowsRequest): QueryResult {
  const by = mark?.by;
  const selected = mark?.split?.value ?? filters.channel?.[0];
  const config = widget.visual_config;
  if (widget.dashboard_id !== 1) {
    const groups = monthly(widget.dashboard_id - 1, selected);
    const title = metrics[widget.dashboard_id - 1] ?? '';
    if (widget.chart_type === 'table') {
      return result([period, title], groups.map((group, i) => [monthName(i), sum(group)]));
    }
    return result([period, source, title], groups.flatMap((group, i) =>
      group.flatMap((v, j) => v && (!by || monthName(i) === by.value) ? [[monthName(i), channels[j] ?? '', v]] : [])));
  }
  if (widget.chart_type === 'kpi') {
    return result([period, widget.title], monthly(widget.position, selected).map((group, i) => [monthName(i), sum(group)]));
  }
  const visible = sales.filter(row => !selected || row.channel === selected);
  if (by) {
    const rows = visible.filter(row => (config.x === date ? row.day : row.city) === by.value);
    return result([date, place, source, ar ? 'المبيعات (ريال)' : 'Sales ($)'], rows.map(r => [r.day, r.city, r.channel, r.value]));
  }
  if (config.x === place) {
    return result([place, amount], cities.map(city => [city, sum(visible.filter(row => row.city === city).map(r => r.value))]));
  }
  const daily = new Map<string, number[]>();
  for (const row of visible) {
    const values = daily.get(row.day) ?? channels.map(() => 0);
    const i = channels.indexOf(row.channel);
    values[i] = (values[i] ?? 0) + row.value;
    daily.set(row.day, values);
  }
  return result([date, source, amount], Array.from(daily).flatMap(([day, values]) =>
    values.flatMap((v, i) => v ? [[day, channels[i] ?? '', v]] : [])));
}
