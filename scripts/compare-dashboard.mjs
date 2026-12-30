// How long a person waits from opening a dashboard's address until all eight
// cards are readable, in MijaScope and in Metabase, on one fresh machine.
//
//   node scripts/compare-dashboard.mjs run <job> <whole|small> <folder>
//   node scripts/compare-dashboard.mjs table <folder>...
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { MIB, docker, healthy, machine, nativeArchitecture } from './compare-common.mjs';
import { CARDS, NETWORK, TOOLS, amountOf, expectedRows, startDatabase, watch } from './compare-dashboard-cards.mjs';

const VISITS = 15;
const WARM_UP = 20;
const TOGETHER = { rounds: 3, people: 5 };
const VIEW = { width: 1440, height: 900 };
const QUIET_MS = 700;
const LIMIT_MS = 120_000;
// A normal connection to a server elsewhere, in bytes a second.
const REMOTE = { offline: false, latency: 40, downloadThroughput: 10e6 / 8, uploadThroughput: 5e6 / 8 };
const COLUMNS = ['job', 'server', 'first_tool', 'tool', 'connection', 'visit', 'n', 'min_amount', 'done_ms', 'first_complete_ms',
  'first_query_ms', 'last_query_ms', 'queries', 'bytes', 'requests', 'problems'];

const wanted = rows => CARDS.map(({ title, kind }, at) => ({
  title, kind,
  texts: ['bar', 'pie', 'table'].includes(kind) ? rows[at].map(row => row[0]) : [],
  numbers: kind === 'scalar' ? [rows[at][0][0]] : kind === 'table' ? rows[at].map(row => row[3]) : [],
}));

// One form for MySQL's text and both products' JSON.
const normal = rows => JSON.stringify(rows.map(row => row.map(cell => {
  const text = String(cell);
  if (/^\d{4}-\d\d-\d\d/.test(text)) return text.slice(0, 10);
  return /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : text;
})));

// A browser with its own empty cache, signed in with the cookie of the session.
export async function person(browser, session, connection) {
  const context = await browser.newContext({ viewport: VIEW, locale: 'en-US', reducedMotion: 'reduce', storageState: session });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const traffic = { flying: new Set(), bytes: 0, requests: 0, problems: [], changed: 0 };
  const settle = id => { traffic.flying.delete(id); traffic.changed = Date.now(); };
  cdp.on('Network.requestWillBeSent', ({ requestId, request }) => {
    if (/^(data|blob):/.test(request.url)) return;
    traffic.requests += 1;
    traffic.flying.add(requestId);
    traffic.changed = Date.now();
  });
  cdp.on('Network.loadingFinished', ({ requestId, encodedDataLength }) => { traffic.bytes += encodedDataLength; settle(requestId); });
  cdp.on('Network.loadingFailed', ({ requestId, errorText, canceled }) => { if (!canceled) traffic.problems.push(errorText); settle(requestId); });
  cdp.on('Network.responseReceived', ({ response }) => {
    if (response.status >= 400) traffic.problems.push(`${response.status} ${new URL(response.url).pathname}`);
  });
  page.on('pageerror', error => traffic.problems.push(`page error: ${error.message}`));
  await cdp.send('Network.enable');
  if (connection === 'remote') await cdp.send('Network.emulateNetworkConditions', REMOTE);
  return { context, page, traffic, cdp };
}

async function quietNetwork(traffic) {
  for (const end = Date.now() + 20_000; Date.now() < end; await sleep(50)) {
    if (!traffic.flying.size && Date.now() - traffic.changed > 500) return;
  }
  traffic.problems.push('the network did not go quiet');
}

export async function visit({ page, traffic }, tool, url, rows, folder) {
  Object.assign(traffic, { bytes: 0, requests: 0, problems: [] });
  traffic.flying.clear();
  await page.goto(url, { waitUntil: 'commit', timeout: LIMIT_MS });
  const seen = await page.evaluate(watch, { selector: tool.cards, cards: wanted(rows), quietMs: QUIET_MS, limitMs: LIMIT_MS });
  if (seen.error) {
    await page.screenshot({ path: `${folder}/failed-${tool.name}.png`, fullPage: true });
    writeFileSync(`${folder}/failed-${tool.name}.html`, await page.content());
    throw new Error(`${tool.name} never finished at ${url}\n${seen.error}\n${traffic.problems.join('\n')}`);
  }
  await quietNetwork(traffic);
  const queries = await page.evaluate(pattern => performance.getEntriesByType('resource')
    .filter(entry => new RegExp(pattern).test(new URL(entry.name).pathname))
    .map(entry => [entry.startTime, entry.responseEnd]), tool.queryPath.source);
  if (queries.length !== CARDS.length) traffic.problems.push(`${queries.length} card queries`);
  return {
    done_ms: Math.round(seen.done), first_complete_ms: Math.round(seen.first),
    first_query_ms: Math.round(Math.min(...queries.map(([start]) => start))),
    last_query_ms: Math.round(Math.max(...queries.map(([, end]) => end))),
    queries: queries.length, bytes: Math.round(traffic.bytes), requests: traffic.requests,
    problems: [...new Set(traffic.problems)].join('; '),
  };
}

// Visits that are not timed. Every card's answer is held against MySQL's own.
export async function warmUp(browser, session, tool, url, expected, folder) {
  for (let index = 0; index < WARM_UP; index += 2) {
    const someone = await person(browser, session, 'local');
    for (const at of [index, index + 1]) {
      const bodies = [];
      const take = response => {
        if (tool.queryPath.test(new URL(response.url()).pathname)) bodies.push(response.json());
      };
      someone.page.on('response', take);
      await visit(someone, tool, `${url}?min_amount=${amountOf(at)}`, expected[at], folder);
      someone.page.off('response', take);
      const got = (await Promise.all(bodies)).map(body => normal(tool.rows(body))).sort();
      const truth = expected[at].map(normal).sort();
      if (JSON.stringify(got) !== JSON.stringify(truth)) {
        throw new Error(`${tool.name} shows other numbers than MySQL for ${amountOf(at)}:\n${got.join('\n')}\nnot\n${truth.join('\n')}`);
      }
    }
    await someone.context.close();
  }
}

export async function idle(name) {
  for (let calm = 0, end = Date.now() + 120_000; calm < 3 && Date.now() < end; await sleep(1000)) {
    const percent = Number(docker('stats', '--no-stream', '--format', '{{.CPUPerc}}', name).replace('%', ''));
    calm = percent < 5 ? calm + 1 : 0;
  }
}

// What every process in the container holds in memory, as scripts/compare-start.mjs reads it.
function residentMiB(id) {
  const read = file => readFileSync(file, 'utf8');
  const kilobytes = read(`/sys/fs/cgroup/system.slice/docker-${id}.scope/cgroup.procs`).trim().split('\n')
    .map(process => Number(/^VmRSS:\s+(\d+) kB$/m.exec(read(`/proc/${process}/status`))?.[1] ?? 0))
    .reduce((total, one) => total + one, 0);
  return Math.round(kilobytes * 1024 / MIB * 10) / 10;
}

async function measure(browser, key, { job, mode, folder, firstTool }, expected, record) {
  const tool = TOOLS[key];
  const limits = mode === 'small' ? tool.small : [];
  const id = docker('run', '--detach', '--name', key, '--network', NETWORK, '--publish', `127.0.0.1:${tool.port}:${tool.port}`,
    ...tool.options, ...limits, tool.image);
  for (const end = Date.now() + 300_000; !await healthy(tool); await sleep(200)) {
    if (Date.now() > end) throw new Error(`${tool.name} did not answer:\n${docker('logs', '--tail', '40', key)}`);
  }
  const setup = await browser.newContext();
  const url = await tool.fill(setup.request, `http://localhost:${tool.port}`);
  const session = await setup.storageState();
  await setup.close();
  if (!session.cookies.length) throw new Error(`${tool.name} gave no session cookie`);
  await idle(key);
  await warmUp(browser, session, tool, url, expected, folder);
  await idle(key);

  let index = WARM_UP;
  const about = { job, server: mode, first_tool: firstTool, tool: tool.name };
  for (const connection of mode === 'small' ? ['local'] : ['local', 'remote']) {
    for (let n = 1; n <= VISITS; n += 1) {
      const someone = await person(browser, session, connection);
      for (const kind of ['first', 'next']) {
        const amount = amountOf(index);
        const result = await visit(someone, tool, `${url}?min_amount=${amount}`, expected[index], folder);
        record('visits', { ...about, connection, visit: kind, n, min_amount: amount, ...result });
        index += 1;
        if (n === VISITS && connection === 'local' && kind === 'first') {
          await someone.page.screenshot({ path: `${folder}/${mode}-${tool.name}-1440x900.png` });
        }
      }
      if (n === VISITS && connection === 'local') {
        await someone.page.setViewportSize({ width: VIEW.width, height: 1500 });
        await sleep(2000);
        await someone.page.screenshot({ path: `${folder}/${mode}-${tool.name}-tall.png` });
      }
      await someone.context.close();
    }
  }

  const facts = { tool: tool.name, image: tool.image, architecture: nativeArchitecture(tool.image), limits };
  if (mode === 'small') {
    facts.residentMiB = residentMiB(id);
    for (let round = 1; round <= TOGETHER.rounds; round += 1) {
      const people = [];
      for (let at = 0; at < TOGETHER.people; at += 1) people.push(await person(browser, session, 'local'));
      const from = performance.now();
      // Each asks for its own value, so no one is served from another's answer.
      const results = await Promise.all(people.map(async (someone, at) => {
        const late = performance.now() - from;
        const result = await visit(someone, tool, `${url}?min_amount=${amountOf(index + at)}`, expected[index + at], folder);
        return { ...result, done_ms: Math.round(result.done_ms + late), first_complete_ms: Math.round(result.first_complete_ms + late) };
      }));
      results.forEach((result, at) => record('together', { ...about, connection: 'local', visit: `round ${round}`, n: at + 1, min_amount: amountOf(index + at), ...result }));
      index += TOGETHER.people;
      for (const someone of people) await someone.context.close();
    }
    facts.residentAfterTogetherMiB = residentMiB(id);
  }
  facts.state = docker('inspect', '--format', '{{.State.Status}} oom={{.State.OOMKilled}} restarts={{.RestartCount}}', id);
  const log = spawnSync('docker', ['logs', key], { encoding: 'utf8', maxBuffer: 64 * MIB });
  writeFileSync(`${folder}/${mode}-${tool.name}-warnings.log`,
    (log.stdout + log.stderr).split('\n').filter(line => /\b(WARN|ERROR)\b|"level":"(WARN|ERROR)"/.test(line)).slice(0, 200).join('\n'));
  docker('rm', '--force', key);
  return facts;
}

async function run(job, mode, folder) {
  mkdirSync(folder, { recursive: true });
  const cell = value => `"${String(value).replaceAll('"', '""').replaceAll('\n', ' ')}"`;
  const record = (file, row) => {
    const path = `${folder}/${file}.csv`;
    if (!existsSync(path)) writeFileSync(path, `${COLUMNS.join(',')}\n`);
    appendFileSync(path, `${COLUMNS.map(column => cell(row[column])).join(',')}\n`);
    console.log([row.tool, row.connection, row.visit, row.n, `${row.done_ms} ms`, row.problems].join(' '));
  };
  const keys = job % 2 ? ['mijascope', 'metabase'] : ['metabase', 'mijascope'];
  for (const image of [...keys.map(key => TOOLS[key].image), 'mysql:8.4']) docker('pull', '--quiet', image);
  await startDatabase();
  const expected = expectedRows(80);
  const { chromium } = await import('playwright');
  const browser = await chromium.launch();
  const facts = { job, mode, browser: browser.version(), machine: machine(), mysql: docker('exec', 'mysql', 'mysql', '--version'), tools: [] };
  for (const key of keys) {
    facts.tools.push(await measure(browser, key, { job, mode, folder, firstTool: TOOLS[keys[0]].name }, expected, record));
    writeFileSync(`${folder}/facts.json`, JSON.stringify(facts, null, 2));
  }
  await browser.close();
}

function readCsv(path) {
  const [head, ...lines] = readFileSync(path, 'utf8').trim().split('\n');
  const names = head.split(',');
  return lines.map(line => Object.fromEntries([...line.matchAll(/"((?:[^"]|"")*)"/g)].map((match, at) => [names[at], match[1]])));
}

const median = numbers => {
  const sorted = numbers.toSorted((a, b) => a - b);
  const half = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2);
};
const spread = rows => rows.length ? `${median(rows)} (${Math.min(...rows)}-${Math.max(...rows)})` : '-';

function table(folders) {
  const gather = file => folders.filter(folder => existsSync(`${folder}/${file}.csv`)).flatMap(folder => readCsv(`${folder}/${file}.csv`));
  const visits = gather('visits');
  // Five at once counts when the last of the five is complete.
  const together = Map.groupBy(gather('together'), row => `${row.job} ${row.tool} ${row.visit}`);
  const last = [...together.values()].map(rows => ({ ...rows[0], done_ms: String(Math.max(...rows.map(row => Number(row.done_ms)))) }));
  const facts = folders.filter(folder => existsSync(`${folder}/facts.json`)).map(folder => JSON.parse(readFileSync(`${folder}/facts.json`, 'utf8')));
  const tools = ['MijaScope', 'Metabase'];
  const jobs = [...new Set(visits.map(row => row.job))].sort();
  const print = (title, rows) => {
    console.log(`\n### ${title}\n\n| Connection | Visit | Job | MijaScope ms | Metabase ms | Metabase / MijaScope |\n|---|---|---|---:|---:|---:|`);
    for (const connection of ['local', 'remote']) {
      for (const kind of ['first', 'next', 'five at once']) {
        const here = rows.filter(row => row.connection === connection && (kind === 'five at once' ? row.visit.startsWith('round') : row.visit === kind));
        if (!here.length) continue;
        for (const job of ['all', ...jobs]) {
          const values = tools.map(tool => here.filter(row => row.tool === tool && (job === 'all' || row.job === job)).map(row => Number(row.done_ms)));
          if (!values[0].length || !values[1].length) continue;
          console.log(`| ${connection} | ${kind} | ${job} | ${spread(values[0])} | ${spread(values[1])} | ${(median(values[1]) / median(values[0])).toFixed(2)} |`);
        }
      }
    }
  };
  print('Whole runner (4 CPU, 16 GB, no limits)', visits.filter(row => row.server === 'whole'));
  print('Small server (1 CPU; MijaScope 1 GB, Metabase 2 GB)', [...visits.filter(row => row.server === 'small'), ...last]);
  console.log('\n### Where the time goes and what is transferred (medians of all jobs)\n');
  console.log('| Server | Connection | Visit | Tool | n | done ms | all present, charts may still move, ms | first query sent ms | last query answered ms | bytes | requests | visits with problems |\n|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const [key, rows] of Map.groupBy(visits, row => `${row.server} | ${row.connection} | ${row.visit} | ${row.tool}`)) {
    const of = column => median(rows.map(row => Number(row[column])));
    console.log(`| ${key} | ${rows.length} | ${of('done_ms')} | ${of('first_complete_ms')} | ${of('first_query_ms')} | ${of('last_query_ms')} | ${of('bytes')} | ${of('requests')} | ${rows.filter(row => row.problems).length} |`);
  }
  console.log('\n### Container after the visits on the small server\n\n| Job | Tool | Resident MiB after single visits | after five at once | State |\n|---|---|---:|---:|---|');
  for (const { job, mode, tools: measured } of facts) {
    if (mode !== 'small') continue;
    for (const one of measured) console.log(`| ${job} | ${one.tool} | ${one.residentMiB} | ${one.residentAfterTogetherMiB} | ${one.state} |`);
  }
  const problems = [...visits, ...gather('together')].filter(row => row.problems);
  console.log(`\nVisits with problems: ${problems.length}`);
  for (const [text, rows] of Map.groupBy(problems, row => `${row.tool}: ${row.problems}`)) console.log(`- ${rows.length} x ${text}`);
  if (facts.length) console.log(`\nChromium ${facts[0].browser}; ${facts[0].mysql}\n${facts[0].tools.map(one => one.image).join(', ')}`);
}

// compare-race-record.mjs imports the visit from here.
if (process.argv[1].endsWith('compare-dashboard.mjs')) {
  const [command, ...rest] = process.argv.slice(2);
  if (command === 'table') table(rest);
  else await run(Number(rest[0]), rest[1], rest[2]);
}
