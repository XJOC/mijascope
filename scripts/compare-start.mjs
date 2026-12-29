// One round on one fresh machine. The published images run one after the other,
// so neither product competes with the other for the processor.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { MIB, docker, downloadMB, healthy, machine, nativeArchitecture, seconds } from './compare-common.mjs';

const QUIET_MS = 120_000;
const READY_LIMIT_MS = 240_000;
const MIJASCOPE = { name: 'MijaScope', image: 'ghcr.io/xjoc/mijhar:v2.20.0', port: 8080, health: '/api/v1/health' };
const METABASE = { name: 'Metabase', image: 'metabase/metabase:v0.66.3.5', port: 3000, health: '/api/health' };
// Java takes a quarter of the memory unless told otherwise, which is the first
// thing an experienced administrator changes on a small server.
const TUNED = { ...METABASE, name: 'Metabase, Java allowed 750 MB', settings: ['--env', 'JAVA_OPTS=-Xmx750m'] };
const limited = memory => ['--cpus', '1', '--memory', memory, '--memory-swap', memory];
const SERVERS = {
  whole: { title: '4 CPU, 16 GB', limits: [], products: [MIJASCOPE, METABASE] },
  '2g': { title: '1 CPU, 2 GB', limits: limited('2g'), products: [MIJASCOPE, METABASE] },
  '1g': { title: '1 CPU, 1 GB', limits: limited('1g'), products: [MIJASCOPE, METABASE, TUNED] },
};

// Null when the container stops by itself or passes the limit. It is asked for
// its state once a second at most, so the question does not slow the start.
async function secondsUntilReady(product, begin) {
  const since = performance.now();
  const id = begin();
  let asked = since;
  while (!await healthy(product)) {
    const now = performance.now();
    if (now - since > READY_LIMIT_MS) return null;
    if (now - asked > 1000) {
      asked = now;
      if (docker('inspect', '--format', '{{.State.Running}}', id) !== 'true') return null;
    }
    await sleep(20);
  }
  return seconds(since);
}

// Two views of one moment. `residentMiB` adds up what every process in the
// container holds in memory, as `ps` reports it. `statsMiB` is the smaller figure
// of `docker stats`, which leaves out pages charged to another group, such as an
// executable already cached while its image was unpacked.
function memory(id) {
  const group = `/sys/fs/cgroup/system.slice/docker-${id}.scope/`;
  const read = file => readFileSync(file, 'utf8');
  const number = (pattern, text) => Number(pattern.exec(text)?.[1] ?? 0);
  const mib = bytes => Math.round(bytes / MIB * 10) / 10;
  const resident = read(group + 'cgroup.procs').trim().split('\n')
    .map(process => number(/^VmRSS:\s+(\d+) kB$/m, read(`/proc/${process}/status`)))
    .reduce((total, kilobytes) => total + kilobytes * 1024, 0);
  const droppable = number(/^inactive_file (\d+)$/m, read(group + 'memory.stat'));
  return { residentMiB: mib(resident), statsMiB: mib(Number(read(group + 'memory.current')) - droppable) };
}

function whyNotReady(id) {
  const { stdout, stderr } = spawnSync('docker', ['logs', '--timestamps', '--tail', '25', id], { encoding: 'utf8' });
  return {
    startedAt: docker('inspect', '--format', '{{.State.StartedAt}}', id),
    finishedAt: docker('inspect', '--format', '{{.State.FinishedAt}}', id),
    lastLines: (stdout + stderr).trim().split('\n'),
  };
}

async function measure(product, limits) {
  const pull = performance.now();
  docker('pull', '--quiet', product.image);
  const pullSeconds = seconds(pull);
  const architecture = nativeArchitecture(product.image);
  // Asked before the start, so the registry's answer cannot stretch the wait below.
  const result = { name: product.name, image: product.image, architecture, pullSeconds, downloadMB: downloadMB([product.image], architecture) };

  let id;
  const publish = `127.0.0.1:${product.port}:${product.port}`;
  result.readySeconds = await secondsUntilReady(product, () => {
    id = docker('run', '--detach', '--publish', publish, ...limits, ...product.settings ?? [], product.image);
    return id;
  });
  if (result.readySeconds !== null) {
    await sleep(QUIET_MS);
    Object.assign(result, memory(id));
    docker('stop', id);
    result.restartSeconds = await secondsUntilReady(product, () => docker('start', id));
  }
  result.state = docker('inspect', '--format', '{{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}}', id);
  if (result.readySeconds === null) result.whyNotReady = whyNotReady(id);
  docker('rm', '--force', id);
  return result;
}

const round = Number(process.argv[2]);
const { title, limits, products } = SERVERS[process.argv[3]];
const order = round % 2 ? products : products.toReversed();
const results = [];
for (const product of order) results.push(await measure(product, limits));
process.stdout.write(JSON.stringify({ round, server: title, limits, results, machine: machine() }) + '\n');
