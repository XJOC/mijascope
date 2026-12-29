// Turns the rounds of `compare-start.mjs` or `compare-tools.mjs` into one table
// of medians, with the lowest and highest reading beside each.
import { readFileSync } from 'node:fs';

const COLUMNS = [
  ['containers', 'Containers'], ['downloadMB', 'Download, MB'],
  ['readySeconds', 'First start, s'], ['restartSeconds', 'Restart, s'],
  ['memoryMiB', 'Memory at rest, shared pages once, MiB'], ['residentMiB', 'Memory at rest, MiB'],
  ['statsMiB', 'Memory in `docker stats`, MiB'], ['killed', 'Processes killed for memory'],
];

function median(sorted) {
  const upper = Math.floor(sorted.length / 2);
  const middle = sorted.length % 2 ? sorted[upper] : (sorted[upper - 1] + sorted[upper]) / 2;
  return Math.round(middle * 100) / 100;
}

function cell(rounds, key) {
  const values = rounds.map(result => result[key]).filter(value => value != null).sort((a, b) => a - b);
  if (!values.length) return 'not ready';
  const missing = rounds.length - values.length;
  const range = values[0] === values.at(-1) ? '' : ` (${values[0]}–${values.at(-1)})`;
  return `**${median(values)}**${range}${missing ? `, ${missing} not ready` : ''}`;
}

const groups = new Map();
for (const file of process.argv.slice(2)) {
  const { server, results } = JSON.parse(readFileSync(file, 'utf8'));
  for (const result of results) {
    const key = [server, result.architecture, result.name, result.image].join(' | ');
    groups.set(key, [...groups.get(key) ?? [], result]);
  }
}

// Each script records its own set of readings.
const recorded = COLUMNS.filter(([key]) => [...groups.values()].flat().some(result => key in result));
console.log(`| Server | Architecture | Product | Image | Rounds | ${recorded.map(([, title]) => title).join(' | ')} |`);
console.log(`| --- | --- | --- | --- | ---: |${' ---: |'.repeat(recorded.length)}`);
for (const [key, rounds] of [...groups].sort(([a], [b]) => a.localeCompare(b))) {
  console.log(`| ${key} | ${rounds.length} | ${recorded.map(([name]) => cell(rounds, name)).join(' | ')} |`);
}
