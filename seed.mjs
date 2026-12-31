// Fills a fresh Snipe-IT through its own REST API with invented data.
export const SNIPE = 'http://127.0.0.1:8000';

export function client(token) {
  return async function call(method, path, body) {
    for (let attempt = 0; ; attempt += 1) {
      const answer = await fetch(`${SNIPE}/api/v1${path}`, {
        method, body: body && JSON.stringify(body),
        headers: { authorization: `Bearer ${token}`, accept: 'application/json', 'content-type': 'application/json' },
      });
      const text = await answer.text();
      if (answer.status >= 500 && attempt < 2 && method === 'GET') continue;
      const data = text.startsWith('{') ? JSON.parse(text) : null;
      if (!answer.ok || !data || data.status === 'error') throw new Error(`${method} ${path}: ${answer.status} ${text.slice(0, 400)}`);
      return data;
    }
  };
}

let state = 20261231;
const random = () => { state = (state * 1103515245 + 12345) % 2147483648; return state / 2147483648; };
const between = (low, high) => low + Math.floor(random() * (high - low + 1));
const pick = (list) => list[between(0, list.length - 1)];
const chance = (percent) => random() * 100 < percent;
const DAY = 86400e3;
const date = (offset) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
const moment = (ago) => new Date(Date.now() - ago * DAY).toISOString().slice(0, 19).replace('T', ' ');
// The same day of the month `months` earlier, so that a warranty ends where intended.
const monthsBefore = (iso, months) => {
  const at = new Date(`${iso}T00:00:00Z`);
  const day = at.getUTCDate();
  at.setUTCDate(1);
  at.setUTCMonth(at.getUTCMonth() - months);
  const last = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 0)).getUTCDate();
  at.setUTCDate(Math.min(day, last));
  return at.toISOString().slice(0, 10);
};

async function each(list, work, width = 6) {
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < list.length) await work(list[next++]);
  }));
}

export async function seed(token) {
  const api = client(token);
  const add = async (path, body) => (await api('POST', path, body)).payload.id;
  const companies = [];
  for (const name of ['Harbor Dental', 'Pine Logistics', 'Maple School']) companies.push(await add('/companies', { name }));
  const locations = [];
  for (const [name, currency] of [['Head office', ''], ['Warehouse', ''], ['Berlin office', 'EUR'], ['London office', 'GBP']]) {
    locations.push(await add('/locations', currency ? { name, currency } : { name }));
  }
  const makers = [await add('/manufacturers', { name: 'Contoso' }), await add('/manufacturers', { name: 'Fabrikam' })];
  const models = [];
  for (const [category, names, weight] of [['Laptops', ['Laptop 14', 'Laptop 16'], 8], ['Monitors', ['Monitor 27'], 6], ['Phones', ['Phone S'], 5],
    ['Docking stations', ['Dock USB-C'], 3], ['Tablets', ['Tablet 11'], 2], ['Printers', ['Office printer'], 2],
    ['Network gear', ['Switch 24'], 2], ['Projectors', ['Projector HD'], 1], ['Cameras', ['Meeting camera'], 1]]) {
    const id = await add('/categories', { name: category, category_type: 'asset' });
    for (const name of names) {
      const model = await add('/models', { name, category_id: id, manufacturer_id: pick(makers) });
      for (let i = 0; i < weight; i += 1) models.push(model);
    }
  }
  const labels = {};
  const own = new Map((await api('GET', '/statuslabels?limit=100')).rows.map((row) => [row.name.toLowerCase(), row.id]));
  console.log(`Snipe-IT's own status labels before seeding: ${[...own.keys()].join(', ') || 'none'}`);
  for (const [name, type] of [['Ready to deploy', 'deployable'], ['Waiting for setup', 'pending'], ['Out for repair', 'pending'],
    ['Broken', 'undeployable'], ['Lost or stolen', 'archived'], ['Retired', 'archived']]) {
    // A fresh Snipe-IT already has some labels of its own; reuse those.
    labels[name] = own.get(name.toLowerCase()) ?? await add('/statuslabels', { name, type });
  }
  const users = [];
  const password = `Synthetic-${date(0)}-only`;
  for (let i = 1; i <= 40; i += 1) {
    users.push(await add('/users', { first_name: 'Person', last_name: String(i).padStart(2, '0'), username: `person${i}`,
      password, password_confirmation: password, company_id: companies[i % 3], location_id: locations[i % 4] }));
  }

  const wanted = [];
  for (let i = 1; i <= 640; i += 1) {
    const roll = between(1, 100);
    const status = roll <= 80 ? 'Ready to deploy' : roll <= 85 ? 'Waiting for setup' : roll <= 89 ? 'Out for repair'
      : roll <= 92 ? 'Broken' : roll <= 95 ? 'Lost or stolen' : 'Retired';
    const months = pick([12, 24, 36, 36]);
    // One in eight has a warranty that ends within the coming 100 days.
    const purchased = chance(12) ? monthsBefore(date(between(-10, 100)), months) : date(-between(1, 1500));
    const body = { asset_tag: `AT-${String(i).padStart(4, '0')}`, model_id: pick(models), status_id: labels[status] };
    if (chance(10)) body.name = `${pick(['Front desk', 'Lab', 'Loan', 'Spare'])} unit ${i}`;
    if (chance(90)) body.company_id = pick(companies);
    if (chance(94)) body.rtd_location_id = pick(locations);
    if (chance(95)) body.purchase_date = purchased;
    if (chance(93)) body.warranty_months = months;
    if (chance(94)) body.purchase_cost = (between(9000, 260000) / 100).toFixed(2);
    const audit = between(1, 100);
    if (audit <= 75) body.next_audit_date = date(audit <= 14 ? -between(1, 200) : between(1, 300));
    wanted.push({ body, status });
  }
  // Month ends, where two ways of adding months can disagree.
  for (const [i, purchased] of ['2024-02-29', '2025-01-31', '2025-03-31', '2025-12-31'].entries()) {
    wanted.push({ body: { asset_tag: `AT-EOM${i}`, model_id: models[0], status_id: labels['Ready to deploy'], company_id: companies[0],
      rtd_location_id: locations[0], purchase_date: purchased, warranty_months: 13, purchase_cost: '500.00' }, status: 'Waiting' });
  }
  const assets = [];
  await each(wanted, async ({ body, status }) => assets.push({ id: await add('/hardware', body), status }));
  assets.sort((a, b) => a.id - b.id);

  const out = assets.filter((a) => a.status === 'Ready to deploy' && chance(72));
  let checkouts = 0;
  await each(out, async (asset) => {
    const give = async (ago) => {
      await api('POST', `/hardware/${asset.id}/checkout`, { checkout_to_type: 'user', assigned_user: pick(users), checkout_at: moment(ago) });
      checkouts += 1;
    };
    if (chance(35)) {
      const first = between(150, 420);
      await give(first);
      await api('POST', `/hardware/${asset.id}/checkin`, {});
      await give(between(0, 149));
    } else {
      await give(between(0, 380));
    }
  });
  const spare = assets.filter((a) => a.status === 'Ready to deploy' && !out.includes(a)).slice(0, 12);
  await each(spare, async (asset) => api('DELETE', `/hardware/${asset.id}`));

  const software = await add('/categories', { name: 'Software', category_type: 'license' });
  const licences = [['Office suite', 50, 47, 0, null], ['Design tool', 10, 10, 1, date(200)], ['Antivirus', 40, 20, 2, date(90)],
    ['Accounting', 5, 5, 0, date(30)], ['PDF editor', 20, 18, 1, null], ['CAD seats', 8, 3, 2, date(365)],
    ['Old mail server', 6, 6, 0, date(-20)], ['Video calls', 30, 26, null, null]];
  for (const [name, seats, used, company, expires] of licences) {
    const body = { name, seats, category_id: software };
    if (company !== null) body.company_id = companies[company];
    const id = await add('/licenses', body);
    const rows = (await api('GET', `/licenses/${id}/seats?limit=100`)).rows;
    for (const [i, row] of rows.slice(0, used).entries()) await api('PATCH', `/licenses/${id}/seats/${row.id}`, { assigned_to: users[i % users.length] });
    // Snipe-IT gives no seat of an expired licence, so the date goes on afterwards.
    if (expires) await api('PATCH', `/licenses/${id}`, { name, seats, category_id: software, expiration_date: expires });
  }
  return { assets: assets.length, checkouts, deleted: spare.length, licences: licences.length };
}
