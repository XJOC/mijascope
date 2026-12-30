// What both scripts share: compose, psql and small helpers.
import { execFileSync } from 'node:child_process';
import { env } from 'node:process';

export const STACK = env.STACK;
export const PROXY = 'http://127.0.0.1:4000';
export const compose = (args, input, extra = []) => execFileSync('docker',
  ['compose', '--project-directory', STACK, '-f', `${STACK}/docker-compose.yml`, '-f', `${STACK}/override.yml`, ...extra, ...args],
  { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], maxBuffer: 1 << 27, cwd: STACK });
// The owner of LiteLLM's database, as its compose file names it.
export const psql = sql => compose(['exec', '-T', 'db', 'psql', '-U', 'llmproxy', '-d', 'litellm', '-qAtX', '-v', 'ON_ERROR_STOP=1', '-F', '\t'], sql).trim();
export const rows = query => JSON.parse(psql(`SELECT COALESCE(json_agg(t), '[]') FROM (${query}) t;`));
export const say = (...words) => console.log(...words);
export const today = new Date().toISOString().slice(0, 10);
export const day = back => new Date(Date.parse(`${today}T00:00:00Z`) - back * 86400000).toISOString().slice(0, 10);
let failures = 0;
export function check(what, ok, seen = '') {
  say(`${ok ? 'ok  ' : 'FAIL'} ${what}${seen === '' ? '' : ` | ${seen}`}`);
  if (!ok) failures += 1;
}
export const finish = () => { say(failures ? `${failures} CHECK(S) FAILED` : 'ALL CHECKS PASSED'); process.exitCode = failures ? 1 : 0; };
