// Stays on one machine: each push of bench-press/live/ask.json (or the laws beside it) is run at once and answered as artifact live-<commit>.
import { spawn, execFileSync } from 'node:child_process';
import { globSync, mkdirSync, readFileSync, rmSync, writeFileSync, existsSync, statSync, readdirSync } from 'node:fs';
import path from 'node:path';
const env = process.env, APP = 'apps/customer', LAWS = `${APP}/src/next/laws-press.test.tsx`, BRANCH = 'bench/press-19353';
const git = (...a) => execFileSync('git', ['-C', '.bench', ...a], { encoding: 'utf8', maxBuffer: 1e8 });
const pinned = path.join(env.RUNNER_WORKSPACE, '..', '_actions', 'actions', 'upload-artifact');
const main = globSync('*/dist/upload/index.js', { cwd: pinned }).map((f) => path.join(pinned, f))[0];
const asks = readFileSync(path.join(main, '..', '..', '..', 'action.yml'), 'utf8').split(/^outputs:/m)[0];
const usual = [...asks.matchAll(/^ {2}([\w-]+):\n(?:(?: {4}.*)?\n)*? {4}default: '?([^'\n]*)'?$/gm)].map(([, n, v]) => [n, v]);
const send = (name, dir) => {
  const inputs = Object.fromEntries([...usual, ...Object.entries({ name, path: dir, 'retention-days': 1, 'compression-level': 1, overwrite: false })].map(([i, v]) => [`INPUT_${i.toUpperCase()}`, String(v)]));
  return new Promise((done) => spawn(process.execPath, [main], { env: { ...env, ...inputs }, stdio: 'inherit' }).on('close', done));
};
const run = (args, out, more = {}) => new Promise((done) => {
  const kid = spawn('node_modules/.bin/vitest', ['run', 'src/next/laws-press.test.tsx', '--reporter=default', '--reporter=json', `--outputFile.json=${process.cwd()}/${out}.json`, ...args], { cwd: APP, env: { ...env, CI: '1', NO_COLOR: '1', ...more } });
  let log = '';
  kid.stdout.on('data', (d) => (log += d)), kid.stderr.on('data', (d) => (log += d));
  const stop = setTimeout(() => kid.kill('SIGKILL'), 240_000);
  kid.on('close', (code) => (clearTimeout(stop), writeFileSync(`${out}.log`, `code ${code}\n${log}`), done(code)));
});
let last = '', idle = Date.now();
while (Date.now() - idle < 40 * 60_000) {
  try { git('fetch', '-q', '--depth=1', 'origin', BRANCH); } catch {}
  const tip = git('rev-parse', 'FETCH_HEAD').trim();
  if (tip === last) { await new Promise((r) => setTimeout(r, 2500)); continue; }
  last = tip; idle = Date.now();
  let ask; try { ask = JSON.parse(git('show', 'FETCH_HEAD:bench-press/live/ask.json')); } catch { continue; }
  if (ask.stop) break;
  const out = `live-out/${tip.slice(0, 10)}`; mkdirSync(out, { recursive: true });
  try { for (const r of ask.runs) {
    const was = {};
    for (const f of r.faults ?? []) { const at = `${APP}/src/next/ui/${f.file}`, s = readFileSync(at, 'utf8'); was[at] ??= s; writeFileSync(at, s.slice(0, f.a) + f.to + s.slice(f.b)); }
    writeFileSync(LAWS, git('show', `FETCH_HEAD:bench-press/live/${r.laws ?? 'laws.tsx'}`));
    await run((r.args ?? []).map((x) => x.replace('$OUT', `${process.cwd()}/${out}`)), `${out}/${r.name}`, { REACH: `${process.cwd()}/${out}/reach.json` });
    for (const [at, s] of Object.entries(was)) writeFileSync(at, s);
  } } catch (e) { writeFileSync(`${out}/error.log`, String(e.stack)); }
  await send(`live-${tip.slice(0, 10)}`, out);
}
