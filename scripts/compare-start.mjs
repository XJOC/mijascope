// One round on one fresh machine. The published images run one after the other,
// so neither product competes with the other for the processor.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { get } from 'node:http';
import { availableParallelism, totalmem } from 'node:os';
import { setTimeout as sleep } from 'node:timers/promises';

const QUIET_MS = 45_000;
const READY_LIMIT_MS = 240_000;
const MIB = 1024 * 1024;
const PRODUCTS = [
  { name: 'MijaScope', image: 'ghcr.io/xjoc/mijhar:v2.20.0', port: 8080, health: '/api/v1/health' },
  { name: 'Metabase', image: 'metabase/metabase:v0.66.3.5', port: 3000, health: '/api/health' },
];

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
const seconds = since => Math.round((performance.now() - since) / 10) / 100;

function healthy({ port, health }) {
  return new Promise(done => {
    const request = get({ host: '127.0.0.1', port, path: health, agent: false }, response => {
      response.resume();
      done(response.statusCode === 200);
    });
    request.setTimeout(1000, () => request.destroy());
    request.on('error', () => done(false));
  });
}

async function secondsUntilReady(product, begin) {
  const since = performance.now();
  begin();
  while (!await healthy(product)) {
    if (performance.now() - since > READY_LIMIT_MS) return null;
    await sleep(20);
  }
  return seconds(since);
}

// What `docker stats` shows: the container's memory without the file pages the
// system can drop at once.
function memory(id) {
  const group = `/sys/fs/cgroup/system.slice/docker-${id}.scope/`;
  const read = file => readFileSync(group + file, 'utf8');
  const droppable = Number(/^inactive_file (\d+)$/m.exec(read('memory.stat'))[1]);
  const mib = bytes => Math.round(bytes / MIB * 10) / 10;
  return { quietMiB: mib(Number(read('memory.current')) - droppable), peakMiB: mib(Number(read('memory.peak'))) };
}

async function measure(product, limits) {
  const pull = performance.now();
  docker('pull', '--quiet', product.image);
  const pullSeconds = seconds(pull);
  const architecture = docker('image', 'inspect', '--format', '{{.Architecture}}', product.image);
  const native = process.arch === 'x64' ? 'amd64' : process.arch;
  if (architecture !== native) throw new Error(`${product.name} would run emulated: ${architecture} on ${native}`);

  let id;
  const publish = `127.0.0.1:${product.port}:${product.port}`;
  const readySeconds = await secondsUntilReady(product, () => {
    id = docker('run', '--detach', '--publish', publish, ...limits, product.image);
  });
  const result = { name: product.name, image: product.image, architecture, pullSeconds, readySeconds };
  if (readySeconds !== null) {
    await sleep(QUIET_MS);
    Object.assign(result, memory(id));
    docker('stop', id);
    result.restartSeconds = await secondsUntilReady(product, () => docker('start', id));
  }
  result.state = docker('inspect', '--format', '{{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}', id);
  docker('rm', '--force', id);
  return result;
}

const round = Number(process.argv[2]);
const small = process.argv[3] === 'small';
const limits = small ? ['--cpus', '1', '--memory', '1g', '--memory-swap', '1g'] : [];
const order = round % 2 ? PRODUCTS : PRODUCTS.toReversed();
const results = [];
for (const product of order) results.push(await measure(product, limits));
process.stdout.write(JSON.stringify({
  round, server: small ? '1 CPU, 1 GiB' : `${availableParallelism()} CPU, ${Math.round(totalmem() / MIB / 1024)} GiB`, results,
}) + '\n');
