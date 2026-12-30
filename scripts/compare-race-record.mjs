// Records what the browser shows while each product opens the dashboard of
// compare-dashboard.mjs, on the remote connection with an empty cache: seven
// recorded visits per product, one product at a time, each beside an unrecorded
// one to show what recording costs.
//
//   node scripts/compare-race-record.mjs <folder> <MijaScope median ms> <Metabase median ms>
import { mkdirSync, writeFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { docker, healthy, machine } from './compare-common.mjs';
import { NETWORK, TOOLS, amountOf, expectedRows, startDatabase } from './compare-dashboard-cards.mjs';
import { idle, person, visit, warmUp } from './compare-dashboard.mjs';

const RECORDED = 7;
const SHOWN = { value: '10', index: 36 };
// MijaScope keeps a result for 60 s, so the same value waits that long to be asked again.
const EXPIRY_MS = 62_000;
const QUALITY = Number(process.env.JPEG_QUALITY ?? 90);

async function recorded(someone, tool, url, rows, folder) {
  const frames = [];
  someone.cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    frames.push({ at: metadata.timestamp * 1000, data });
    someone.cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
  });
  await someone.cdp.send('Page.startScreencast', { format: 'jpeg', quality: QUALITY, maxWidth: 1440, maxHeight: 900, everyNthFrame: 1 });
  const result = await visit(someone, tool, url, rows, folder);
  const origin = await someone.page.evaluate(() => performance.timeOrigin);
  await someone.cdp.send('Page.stopScreencast');
  // Times from the opening of the address; what came before belongs to the blank page.
  return { ...result, frames: frames.map(({ at, data }) => ({ ms: Math.round(at - origin), data })).filter(frame => frame.ms >= 0) };
}

const median = numbers => numbers.toSorted((a, b) => a - b)[Math.floor(numbers.length / 2)];

async function film(browser, key, target, expected, folder) {
  const tool = TOOLS[key];
  docker('run', '--detach', '--name', key, '--network', NETWORK, '--publish', `127.0.0.1:${tool.port}:${tool.port}`, ...tool.options, tool.image);
  for (const end = Date.now() + 300_000; !await healthy(tool); await sleep(200)) {
    if (Date.now() > end) throw new Error(`${tool.name} did not answer`);
  }
  const setup = await browser.newContext();
  const url = await tool.fill(setup.request, `http://localhost:${tool.port}`);
  const session = await setup.storageState();
  await setup.close();
  await idle(key);
  await warmUp(browser, session, tool, url, expected, folder);
  await idle(key);

  const takes = [];
  const plain = [];
  let free = 0;
  for (let n = 1; n <= RECORDED; n += 1) {
    await sleep(Math.max(0, free - Date.now()));
    for (const recording of n % 2 ? [true, false] : [false, true]) {
      const someone = await person(browser, session, 'remote');
      if (recording) {
        takes.push({ n, ...await recorded(someone, tool, `${url}?min_amount=${SHOWN.value}`, expected[SHOWN.index], folder) });
        free = Date.now() + EXPIRY_MS;
      } else {
        plain.push({ n, ...await visit(someone, tool, `${url}?min_amount=${amountOf(40 + n)}`, expected[40 + n], folder) });
      }
      await someone.context.close();
    }
    console.log(tool.name, n, 'recorded', takes.at(-1).done_ms, 'plain', plain.at(-1).done_ms);
  }
  docker('rm', '--force', key);

  const chosen = takes.toSorted((a, b) => Math.abs(a.done_ms - target) - Math.abs(b.done_ms - target))[0];
  mkdirSync(`${folder}/${key}`, { recursive: true });
  chosen.frames.forEach((frame, at) => writeFileSync(`${folder}/${key}/${String(at).padStart(4, '0')}.jpg`, Buffer.from(frame.data, 'base64')));
  const bare = ({ frames, ...rest }) => ({ ...rest, ...frames && { frame_ms: frames.map(frame => frame.ms) } });
  return {
    tool: tool.name, image: tool.image, target_ms: target, chosen: chosen.n,
    median_recorded_ms: median(takes.map(take => take.done_ms)), median_plain_ms: median(plain.map(one => one.done_ms)),
    takes: takes.map(bare), plain,
  };
}

const [folder, ...targets] = process.argv.slice(2);
mkdirSync(folder, { recursive: true });
for (const image of [TOOLS.mijascope.image, TOOLS.metabase.image, 'mysql:8.4']) docker('pull', '--quiet', image);
await startDatabase();
const expected = expectedRows(80);
const { chromium } = await import('playwright');
const browser = await chromium.launch();
const takes = { quality: QUALITY, browser: browser.version(), machine: machine(), tools: {} };
for (const [at, key] of ['mijascope', 'metabase'].entries()) {
  takes.tools[key] = await film(browser, key, Number(targets[at]), expected, folder);
  writeFileSync(`${folder}/takes.json`, JSON.stringify(takes, null, 1));
}
await browser.close();
