// One round on one fresh Linux machine. Each tool is installed the way its own
// documentation says, runs alone, and is removed before the next one starts.
// Run it as root on a machine you can throw away: it sets the limits through
// systemd, reads the memory of every process and deletes the images it used.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { MIB, docker, downloadMB, healthy, machine, nativeArchitecture, seconds } from './compare-common.mjs';

const READY_LIMIT_MS = 900_000;
const QUIET_MS = 120_000;
// A health check starts a process of its own for a moment, so the lowest of
// several readings counts.
const READINGS = 7;
const READING_GAP_MS = 5_000;
const NAME = 'compare';
const SLICE = `${NAME}.slice`;
const GROUP = `/sys/fs/cgroup/${SLICE}`;
const WORK = mkdtempSync(join(tmpdir(), `${NAME}-`));
const REDASH_SETUP = '5190b9ed99cd6b8d6663ef1f74ffcf8eea309636';

const SERVERS = {
  whole: { title: '4 CPU, 16 GB' },
  '2g': { title: '1 CPU, 2 GB', memory: '2G' },
  '1g': { title: '1 CPU, 1 GB', memory: '1G' },
};

const TOOLS = [
  { name: 'MijaScope', image: 'ghcr.io/xjoc/mijhar:v2.20.2', port: 8080, health: '/api/v1/health' },
  { name: 'Grafana', image: 'grafana/grafana:13.4.1', port: 3000, health: '/api/health' },
  { name: 'Metabase', image: 'metabase/metabase:v0.66.3.5', port: 3000, health: '/api/health' },
  {
    // https://github.com/getredash/setup
    name: 'Redash', port: 5000, health: '/ping',
    install: `curl -fsSLO https://raw.githubusercontent.com/getredash/setup/${REDASH_SETUP}/setup.sh
      REDASH_BRANCH=${REDASH_SETUP} sh setup.sh --dont-start --version 26.9.0`,
    file: '/opt/redash/compose.yaml',
    prepare: ['run', '--rm', 'server', 'create_db'],
  },
  {
    // https://superset.apache.org/admin-docs/installation/docker-compose, option 4
    name: 'Superset', port: 8088, health: '/health',
    install: 'git clone --quiet --depth 1 --branch 6.1.0 https://github.com/apache/superset',
    file: join(WORK, 'superset/docker-compose-image-tag.yml'),
    environment: { TAG: '6.1.0-dev' },
    // The setup loads sample dashboards before it first answers. Leaving them
    // out only makes it start sooner.
    changes: { 'superset-init': { environment: { SUPERSET_LOAD_EXAMPLES: 'no' } } },
  },
];

// All containers of a tool share the memory and the processor of one server.
function limitServer(memory) {
  const limits = memory ? ['CPUQuota=100%', `MemoryMax=${memory}`, 'MemorySwapMax=0'] : [];
  writeFileSync(`/run/systemd/system/${SLICE}`, ['[Slice]', 'MemoryAccounting=yes', ...limits, ''].join('\n'));
  execFileSync('systemctl', ['daemon-reload']);
  execFileSync('systemctl', ['start', SLICE]);
}

// Each container is told the size of the server too. Java plans its memory by the
// limit of its own container and would otherwise see the whole machine.
function oneContainer({ image, port }, memory) {
  docker('pull', '--quiet', image);
  const limits = memory ? ['--cpus', '1', '--memory', memory] : [];
  return {
    images: [image],
    begin: () => docker('run', '--detach', '--name', NAME, '--cgroup-parent', SLICE, ...limits, '--publish', `127.0.0.1:${port}:${port}`, image),
    logs: () => spawnSync('docker', ['logs', '--timestamps', '--tail', '25', NAME], { encoding: 'utf8' }),
    remove: () => {
      docker('rm', '--force', '--volumes', NAME);
      docker('rmi', image);
    },
  };
}

// The tool's own Compose file stays as it is. A second file places every
// container under the limits of the whole server.
function severalContainers({ name, install, file, prepare, environment, changes }, memory) {
  const options = { cwd: WORK, encoding: 'utf8', env: { ...process.env, ...environment }, timeout: READY_LIMIT_MS };
  const own = ['compose', '--project-name', NAME, '--file', file];
  const run = args => execFileSync('docker', args, { ...options, stdio: ['ignore', 'pipe', 'inherit'] }).trim();
  execFileSync('bash', ['-euc', install], { ...options, stdio: ['ignore', 'ignore', 'inherit'] });

  const services = run([...own, 'config', '--services']).split('\n')
    .map(service => [service, { cgroup_parent: SLICE, ...(memory && { cpus: 1, mem_limit: memory }), ...changes?.[service] }]);
  const placement = join(WORK, `${name}.json`);
  writeFileSync(placement, JSON.stringify({ services: Object.fromEntries(services) }));
  const all = [...own, '--file', placement];
  run([...all, 'pull', '--quiet']);
  return {
    images: [...new Set(run([...all, 'config', '--images']).split('\n'))],
    begin: () => {
      if (prepare) run([...all, ...prepare]);
      run([...all, 'up', '--detach']);
    },
    logs: () => spawnSync('docker', [...all, 'logs', '--no-color', '--timestamps', '--tail', '12'], options),
    remove: () => run([...all, 'down', '--volumes', '--rmi', 'all']),
  };
}

const containers = () => readdirSync(GROUP).filter(name => name.startsWith('docker-') && name.endsWith('.scope'));
const number = (pattern, text) => Number(pattern.exec(text)?.[1] ?? 0);
const killed = () => number(/^oom_kill (\d+)$/m, readFileSync(`${GROUP}/memory.events`, 'utf8'));

// Null when the tool cannot start here. One container that stops has given up.
// Several restart each other, so only the limit ends that wait.
async function secondsUntilReady(tool, begin) {
  const since = performance.now();
  try {
    begin();
  } catch {
    return null;
  }
  while (!await healthy(tool)) {
    const gaveUp = tool.image && containers().length === 0;
    if (gaveUp || performance.now() - since > READY_LIMIT_MS) return null;
    await sleep(20);
  }
  return seconds(since);
}

function heldBy(process) {
  try {
    return readFileSync(`/proc/${process}/smaps_rollup`, 'utf8');
  } catch {
    // It ended after the list of processes was read, so it holds nothing.
    return '';
  }
}

// `memoryMiB` counts a page shared by several processes once, divided between
// them, so a tool with many workers is not charged for the same page again and
// again. `residentMiB` adds up what `ps` shows for each process, and `statsMiB`
// is the figure of `docker stats`.
function memory() {
  const running = containers();
  const held = running
    .flatMap(container => readFileSync(`${GROUP}/${container}/cgroup.procs`, 'utf8').split('\n').filter(Boolean))
    .map(heldBy);
  const total = pattern => held.reduce((sum, text) => sum + number(pattern, text) * 1024, 0);
  const mib = bytes => Math.round(bytes / MIB * 10) / 10;
  const droppable = number(/^inactive_file (\d+)$/m, readFileSync(`${GROUP}/memory.stat`, 'utf8'));
  return {
    containers: running.length,
    memoryMiB: mib(total(/^Pss:\s+(\d+) kB$/m)),
    residentMiB: mib(total(/^Rss:\s+(\d+) kB$/m)),
    statsMiB: mib(Number(readFileSync(`${GROUP}/memory.current`, 'utf8')) - droppable),
  };
}

async function memoryAtRest() {
  await sleep(QUIET_MS);
  const readings = [memory()];
  while (readings.length < READINGS) {
    await sleep(READING_GAP_MS);
    readings.push(memory());
  }
  return readings.toSorted((a, b) => a.memoryMiB - b.memoryMiB)[0];
}

async function measure(tool, serverMemory) {
  const { images, begin, logs, remove } = (tool.image ? oneContainer : severalContainers)(tool, serverMemory);
  const [architecture] = images.map(nativeArchitecture);
  const result = { name: tool.name, image: images.join(' + '), architecture, downloadMB: downloadMB(images, architecture) };
  const before = killed();
  result.readySeconds = await secondsUntilReady(tool, begin);
  if (result.readySeconds === null) {
    const { stdout, stderr } = logs();
    result.lastLines = (stdout + stderr).trim().split('\n');
  } else {
    Object.assign(result, await memoryAtRest(), { answering: await healthy(tool) });
  }
  result.killed = killed() - before;
  remove();
  return result;
}

if (process.getuid() !== 0) throw new Error('Run this as root: it reads the memory of every process.');
const round = Number(process.argv[2]);
const server = SERVERS[process.argv[3]];
const first = (round - 1) % TOOLS.length;
limitServer(server.memory);
const results = [];
for (const tool of [...TOOLS.slice(first), ...TOOLS.slice(0, first)]) results.push(await measure(tool, server.memory));
process.stdout.write(JSON.stringify({ round, server: server.title, results, machine: machine() }) + '\n');
