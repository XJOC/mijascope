// What compare-dashboard.mjs measures: the generated data, the eight cards as one
// SQL text for both products, how each product is run and filled, and when its
// cards count as readable.
import { execFileSync } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { docker } from './compare-common.mjs';

export const NETWORK = 'bench';
const DATABASE = 'shop';
const ROOT_WORD = randomBytes(12).toString('hex');
const READER = { user: 'reader', password: randomBytes(12).toString('hex') };
const ADMIN = { email: 'admin@example.com', password: `Bench-${randomBytes(12).toString('hex')}-1a` };

export const FILTER = 'min_amount';
const WHERE = `[[WHERE o.amount >= {{${FILTER}}}]]`;
const FROM = 'FROM orders o';

// Widths are on 24 columns in both products; heights are each one's own row units.
export const CARDS = [
  { title: 'Orders', kind: 'scalar', sql: `SELECT COUNT(*) AS orders ${FROM} ${WHERE}` },
  { title: 'Revenue', kind: 'scalar', sql: `SELECT ROUND(SUM(o.amount)) AS revenue ${FROM} ${WHERE}` },
  { title: 'Average order', kind: 'scalar', sql: `SELECT ROUND(AVG(o.amount), 2) AS average_order ${FROM} ${WHERE}` },
  { title: 'Buyers', kind: 'scalar', sql: `SELECT COUNT(DISTINCT o.customer_id) AS buyers ${FROM} ${WHERE}` },
  {
    title: 'Revenue by month', kind: 'line', x: 'month', y: 'revenue',
    sql: `SELECT CAST(DATE_FORMAT(o.ordered_on, '%Y-%m-01') AS DATE) AS month, ROUND(SUM(o.amount)) AS revenue ${FROM} ${WHERE} GROUP BY month ORDER BY month`,
  },
  {
    title: 'Revenue by category', kind: 'bar', x: 'category', y: 'revenue',
    sql: `SELECT p.category AS category, ROUND(SUM(o.amount)) AS revenue ${FROM} JOIN products p ON p.id = o.product_id ${WHERE} GROUP BY p.category ORDER BY revenue DESC`,
  },
  {
    title: 'Orders by region', kind: 'pie', x: 'region', y: 'orders',
    sql: `SELECT c.region AS region, COUNT(*) AS orders ${FROM} JOIN customers c ON c.id = o.customer_id ${WHERE} GROUP BY c.region ORDER BY orders DESC`,
  },
  {
    title: 'Top customers', kind: 'table',
    sql: `SELECT c.name AS customer, c.city AS city, COUNT(*) AS orders, ROUND(SUM(o.amount)) AS total ${FROM} JOIN customers c ON c.id = o.customer_id ${WHERE} GROUP BY c.id, c.name, c.city ORDER BY total DESC, c.id LIMIT 10`,
  },
];

const PLACES = [
  { col: 0, width: 6 }, { col: 6, width: 6 }, { col: 12, width: 6 }, { col: 18, width: 6 },
  { col: 0, width: 12 }, { col: 12, width: 12 }, { col: 0, width: 12 }, { col: 12, width: 12 },
];
const MIJASCOPE_HEIGHT = { scalar: 1, line: 2, bar: 2, pie: 3, table: 3 };
// The table takes 11 so that all ten of its rows show without scrolling.
const METABASE_HEIGHT = { scalar: 3, line: 6, bar: 6, pie: 9, table: 11 };
const METABASE_ROW = { scalar: 0, line: 3, bar: 3, pie: 9, table: 9 };

export const amountOf = index => ((100 + index * 25) / 100).toFixed(2);

function mysql(input) {
  return execFileSync('docker', ['exec', '-i', '-e', `MYSQL_PWD=${ROOT_WORD}`, 'mysql',
    'mysql', '-uroot', '-h127.0.0.1', '--batch', '--skip-column-names'],
  { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

const digits = `SELECT 0 AS d ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(d => `UNION ALL SELECT ${d}`).join(' ')}`;
// The numbers 0 to count - 1.
const series = count => `(SELECT a.d + b.d*10 + c.d*100 + e.d*1000 + f.d*10000 + g.d*100000 AS n
  FROM (${digits}) a, (${digits}) b, (${digits}) c, (${digits}) e, (${digits}) f, (${digits}) g) s WHERE n < ${count}`;
// The same pseudo-random number on every machine, independent per salt.
const random = (salt, count) => `MOD(CONV(SUBSTR(MD5(CONCAT('${salt}', n)), 1, 8), 16, 10), ${count})`;

const SCHEMA = `
CREATE DATABASE ${DATABASE};
USE ${DATABASE};
CREATE TABLE customers (id INT PRIMARY KEY, name VARCHAR(40) NOT NULL, city VARCHAR(40) NOT NULL, region VARCHAR(20) NOT NULL);
CREATE TABLE products (id INT PRIMARY KEY, name VARCHAR(40) NOT NULL, category VARCHAR(30) NOT NULL);
CREATE TABLE orders (id INT PRIMARY KEY, customer_id INT NOT NULL, product_id INT NOT NULL,
  ordered_on DATE NOT NULL, amount DECIMAL(10,2) NOT NULL,
  FOREIGN KEY (customer_id) REFERENCES customers (id), FOREIGN KEY (product_id) REFERENCES products (id));
INSERT INTO customers SELECT n + 1, CONCAT('Customer ', LPAD(n + 1, 5, '0')),
  ELT(1 + ${random('t', 8)}, 'Riyadh', 'Jeddah', 'Dammam', 'Makkah', 'Madinah', 'Tabuk', 'Abha', 'Hail'),
  ELT(1 + ${random('r', 5)}, 'Central', 'Western', 'Eastern', 'Northern', 'Southern') FROM ${series(40000)};
INSERT INTO products SELECT n + 1, CONCAT('Product ', n + 1),
  ELT(1 + MOD(n, 8), 'Books', 'Games', 'Garden', 'Grocery', 'Health', 'Office', 'Sports', 'Toys') FROM ${series(500)};
INSERT INTO orders SELECT n + 1, 1 + ${random('c', 40000)}, 1 + ${random('p', 500)},
  DATE_ADD('2025-01-01', INTERVAL ${random('d', 730)} DAY), 1 + ${random('a', 19901)} / 100 FROM ${series(200000)};
ANALYZE TABLE customers, products, orders;
CREATE USER '${READER.user}'@'%' IDENTIFIED BY '${READER.password}';
GRANT SELECT ON ${DATABASE}.* TO '${READER.user}'@'%';
`;

export async function startDatabase() {
  docker('network', 'create', NETWORK);
  docker('run', '--detach', '--name', 'mysql', '--network', NETWORK, '--env', `MYSQL_ROOT_PASSWORD=${ROOT_WORD}`, 'mysql:8.4');
  // The image's first start listens on a socket only, so TCP answers once it is done.
  for (const end = Date.now() + 120_000; ; await sleep(1000)) {
    try {
      mysql('SELECT 1;');
      break;
    } catch (error) {
      if (Date.now() > end) throw error;
    }
  }
  mysql(SCHEMA);
}

/** The true rows of every card for each of the first `count` filter values, read from MySQL itself. */
export function expectedRows(count) {
  const script = [`USE ${DATABASE};`];
  for (let index = 0; index < count; index += 1) {
    CARDS.forEach((card, at) => {
      const sql = card.sql.replace(`[[WHERE o.amount >= {{${FILTER}}}]]`, `WHERE o.amount >= ${amountOf(index)}`);
      script.push(`SELECT '##', ${index}, ${at};`, `${sql};`);
    });
  }
  const expected = Array.from({ length: count }, () => CARDS.map(() => []));
  let rows;
  for (const line of mysql(script.join('\n')).trim().split('\n')) {
    const cells = line.split('\t');
    if (cells[0] === '##') rows = expected[Number(cells[1])][Number(cells[2])];
    else rows.push(cells);
  }
  return expected;
}

async function call(request, method, url, data, headers) {
  const answer = await request.fetch(url, { method, data, headers, timeout: 90_000 });
  const text = await answer.text();
  if (!answer.ok()) throw new Error(`${method} ${new URL(url).pathname}: ${answer.status()} ${text.slice(0, 500)}`);
  return text ? JSON.parse(text) : null;
}

async function fillMijaScope(request, origin) {
  const post = (path, data) => call(request, 'POST', `${origin}/api/v1${path}`, data, { origin });
  await post('/auth/setup', { email: ADMIN.email, name: 'Admin', password: ADMIN.password });
  // The limits are the ones the "Add database" form starts with.
  const project = await post('/admin/projects', {
    name: 'Shop', slug: 'shop', kind: 'mysql', env_url_key: null, db_name: DATABASE,
    connection: { host: 'mysql', port: 3306, ...READER },
    max_connections: 3, max_rows: 5000, max_bytes: 8 * 1024 * 1024, query_timeout_ms: 10000, is_active: true,
  });
  const folder = await post('/admin/folders', { parent_id: null, name: 'Sales', sort_order: 0 });
  const board = await post('/admin/dashboards', {
    folder_id: folder.id, title: 'Shop sales', description: '',
    filters: [{ name: FILTER, label: 'Minimum amount', kind: 'number', multiple: false, allowed_values: [] }],
  });
  for (const [at, card] of CARDS.entries()) {
    await post('/admin/widgets', {
      dashboard_id: board.id, project_id: project.id, title: card.title,
      chart_type: card.kind === 'scalar' ? 'kpi' : card.kind, sql_query: card.sql,
      visual_config: { x: card.x ?? null, y: card.y ? [card.y] : [] },
      position: at, width: PLACES[at].width, height: MIJASCOPE_HEIGHT[card.kind],
      tab_id: null, body: null, rows_sql: null, builder: null,
    });
  }
  // The same sign-in a person's browser makes; its cookie is what every visit carries.
  await post('/auth/password', { email: ADMIN.email, password: ADMIN.password });
  return `${origin}/dashboards/${board.id}`;
}

async function fillMetabase(request, origin) {
  const api = (method, path, data) => call(request, method, `${origin}/api${path}`, data);
  const properties = await api('GET', '/session/properties');
  await api('POST', '/setup', {
    token: properties['setup-token'],
    user: { email: ADMIN.email, password: ADMIN.password, first_name: 'Bench', last_name: 'Admin' },
    // Tracking off keeps the runner from sending usage events during the visits.
    prefs: { site_name: 'Bench', site_locale: 'en', allow_tracking: false },
  });
  const database = await api('POST', '/database', {
    engine: 'mysql', name: 'Shop',
    details: { host: 'mysql', port: 3306, dbname: DATABASE, user: READER.user, password: READER.password,
      ssl: false, 'additional-options': 'allowPublicKeyRetrieval=true' },
  });
  for (const end = Date.now() + 240_000; ; await sleep(1000)) {
    const { initial_sync_status: status } = await api('GET', `/database/${database.id}`);
    if (status === 'complete') break;
    if (Date.now() > end) throw new Error(`Metabase did not finish its first sync: ${status}`);
  }
  const tag = { id: randomUUID(), name: FILTER, 'display-name': 'Minimum amount', type: 'number' };
  const parameter = { id: 'a1b2c3d4', name: 'Minimum amount', slug: FILTER, type: 'number/=', sectionId: 'number' };
  const dashcards = [];
  for (const [at, card] of CARDS.entries()) {
    const saved = await api('POST', '/card', {
      name: card.title, display: card.kind,
      dataset_query: { type: 'native', database: database.id, native: { query: card.sql, 'template-tags': { [FILTER]: tag } } },
      visualization_settings: card.kind === 'pie' ? { 'pie.dimension': card.x, 'pie.metric': card.y }
        : card.x ? { 'graph.dimensions': [card.x], 'graph.metrics': [card.y] } : {},
    });
    dashcards.push({
      id: -1 - at, card_id: saved.id, col: PLACES[at].col, row: METABASE_ROW[card.kind],
      size_x: PLACES[at].width, size_y: METABASE_HEIGHT[card.kind], visualization_settings: {},
      parameter_mappings: [{ parameter_id: parameter.id, card_id: saved.id, target: ['variable', ['template-tag', FILTER]] }],
    });
  }
  const board = await api('POST', '/dashboard', { name: 'Shop sales', parameters: [parameter] });
  await api('PUT', `/dashboard/${board.id}`, { dashcards, parameters: [parameter] });
  await api('POST', '/session', { username: ADMIN.email, password: ADMIN.password });
  return `${origin}/dashboard/${board.id}`;
}

// `small` is the tool's container on the small server: one processor, no swap.
// Metabase gets 2 GB there, the smallest size at which it started when measured.
const limited = memory => ['--cpus', '1', '--memory', memory, '--memory-swap', memory];

export const TOOLS = {
  mijascope: {
    name: 'MijaScope', image: 'ghcr.io/xjoc/mijhar:v2.20.2', port: 8080, health: '/api/v1/health',
    options: ['--volume', 'mijhar-data:/var/lib/mijhar'], small: limited('1g'),
    fill: fillMijaScope,
    cards: '[data-card]',
    queryPath: /\/api\/v1\/widgets\/\d+\/run$/,
    rows: body => body.rows,
  },
  metabase: {
    name: 'Metabase', image: 'metabase/metabase:v0.66.4.1', port: 3000, health: '/api/health',
    options: [], small: limited('2g'),
    fill: fillMetabase,
    cards: '[data-testid="dashcard-container"]',
    queryPath: /\/api\/dashboard\/\d+\/dashcard\/\d+\/card\/\d+\/query$/,
    rows: body => body.data.rows,
  },
};

// Runs in the page. Times count from the start of the navigation. The answer is
// the last moment anything in a card changed, once every card holds what it
// should and has then stayed the same for `quietMs`.
export function watch({ selector, cards, quietMs, limitMs }) {
  const LOADING = '[aria-busy="true"], .animate-pulse, [data-testid="loading-indicator"], [data-testid="loading-spinner"], [data-testid*="skeleton"]';
  const shown = element => element.getClientRects().length > 0;
  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  const colours = new Map();
  // Any CSS colour notation, read back as pixels: grid lines and text are grey, data is not.
  const coloured = value => {
    if (!colours.has(value)) {
      probe.clearRect(0, 0, 1, 1);
      probe.fillStyle = 'rgba(0,0,0,0)';
      probe.fillStyle = value;
      probe.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = probe.getImageData(0, 0, 1, 1).data;
      colours.set(value, a > 80 && Math.max(r, g, b) - Math.min(r, g, b) > 40);
    }
    return colours.get(value);
  };
  const hash = (seed, number) => Math.imul(seed ^ number, 16777619) >>> 0;
  const painted = value => value !== 'transparent' && value !== 'rgba(0, 0, 0, 0)';
  // What a card has drawn: how many data marks, and a fingerprint of them.
  function drawing(card, kind) {
    let marks = 0;
    let print = 0;
    for (const canvas of card.querySelectorAll('canvas')) {
      if (canvas.clientWidth < 100 || canvas.clientHeight < 50 || !canvas.width) continue;
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      let pixels = 0;
      for (let at = 0; at < data.length; at += 8) {
        if (data[at + 3] > 80 && Math.max(data[at], data[at + 1], data[at + 2]) - Math.min(data[at], data[at + 1], data[at + 2]) > 40) pixels += 1;
        print = hash(print, data[at] + (data[at + 3] << 8));
      }
      if (pixels > 100) marks += 100;
    }
    for (const svg of card.querySelectorAll('svg')) {
      const box = svg.getBoundingClientRect();
      if (box.width < 150 || box.height < 80) continue;
      for (const path of svg.querySelectorAll('path')) {
        const d = path.getAttribute('d') ?? '';
        for (let at = 0; at < d.length; at += 1) print = hash(print, d.charCodeAt(at));
        if (path.closest('defs, clipPath') || d.length < 8) continue;
        const style = getComputedStyle(path);
        if (coloured(style.fill) || coloured(style.stroke)) marks += 1;
      }
    }
    // Bars written as page elements rather than drawn. MijaScope paints the
    // longest one in colour and the rest pale, so any paint counts.
    for (const element of kind === 'bar' ? card.querySelectorAll('span, div') : []) {
      const box = element.getBoundingClientRect();
      if (box.width < 40 || box.height < 8 || box.height > 40 || element.childElementCount || element.textContent) continue;
      if (painted(getComputedStyle(element).backgroundColor)) {
        marks += 1;
        print = hash(print, Math.round(box.width * 10));
      }
    }
    return { marks, print };
  }
  const number = text => text.replace(/[\s,]/g, '');
  const NEEDED = { line: 1, bar: 8, pie: 5 };
  // Null, or why not, while a card is incomplete; else the fingerprint of all of them.
  function read(explain) {
    const missing = [];
    const loading = [...document.querySelectorAll(LOADING)].filter(shown);
    if (loading.length) {
      if (!explain) return null;
      missing.push(`loading: ${loading.slice(0, 3).map(element => element.outerHTML.slice(0, 200)).join(' | ')}`);
    }
    const found = [...document.querySelectorAll(selector)];
    const prints = [];
    const drawings = [];
    for (const want of cards) {
      const card = found.find(one => [...one.querySelectorAll('*')].some(element => element.textContent.trim() === want.title));
      let fault = null;
      if (!card || !shown(card)) fault = 'no card';
      else {
        const text = card.textContent;
        const plain = number(text);
        // A bar chart may leave out an axis label that would overlap its neighbour
        // (Metabase does); the count of bars still has to be complete.
        const unnamed = want.texts.filter(one => !text.includes(one)).length;
        if (unnamed > (want.kind === 'bar' ? 2 : 0)) fault = 'names';
        else if (want.kind === 'table' && want.numbers.some(one => !plain.includes(String(Number(one))))) fault = 'totals';
        else if (want.kind === 'scalar' && ![...card.querySelectorAll('*')].some(element => {
          const written = number(element.textContent);
          return /^\d+(\.\d+)?$/.test(written) && Number(written) === Number(want.numbers[0]) && shown(element);
        })) fault = 'figure';
        else {
          prints.push(number(text));
          if (NEEDED[want.kind]) drawings.push([want, card]);
        }
      }
      if (fault) {
        if (!explain) return null;
        missing.push(`${want.title}: ${fault}: ${card?.textContent.slice(0, 200) ?? ''}`);
      }
    }
    // Reading pixels costs time, so only a page that has passed everything else pays it.
    for (const [want, card] of drawings) {
      const { marks, print } = drawing(card, want.kind);
      if (marks >= NEEDED[want.kind]) prints.push(print);
      else if (!explain) return null;
      else missing.push(`${want.title}: ${marks} marks`);
    }
    return explain ? `${found.length} cards; ${missing.join('\n')}` : prints.join('/');
  }
  return new Promise(resolve => {
    let changedAt = null;
    let first = null;
    let last = null;
    const tick = () => {
      const now = performance.now();
      const state = read(false);
      if (state === null) changedAt = null;
      else {
        first ??= now;
        if (state !== last) changedAt = now;
      }
      last = state;
      if (changedAt !== null && now - changedAt >= quietMs) resolve({ done: changedAt, first });
      else if (now > limitMs) resolve({ error: read(true) });
      else requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}
