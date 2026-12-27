// A first start on a machine that has kept nothing: how long until the practice exchange has its markets, and what the real exchange answers
// meanwhile. When it turns the first question away, the same question goes over an open line beside it. turned-away.mjs <out dir>
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
const at = (list, q) => { const s = [...list].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]) : null; };
const told = (list) => ({ of: list.length, p50: at(list, 0.5), p95: at(list, 0.95), most: at(list, 1) });
{
  const out = process.argv[2];
  fs.mkdirSync(out, { recursive: true });
  const REPO = process.cwd();
  const git = (...args) => { const r = spawnSync('git', args, { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };
  git('fetch', '-q', '--depth', '1', 'origin', 'main');
  const MAIN = path.join(REPO, '.main');
  if (!fs.existsSync(MAIN)) git('worktree', 'add', '-q', '--detach', MAIN, 'FETCH_HEAD');
  const { resolveEsbuild } = await import(pathToFileURL(path.join(REPO, 'tooling/scripts/fast-emit-ts.mjs')).href);
  const esbuild = resolveEsbuild(REPO);
  const bundle = async (root, name) => {
    const outfile = path.join(REPO, `books-${name}.mjs`);
    await esbuild.build({
      entryPoints: [path.join(root, 'packages/venue-practice/src/serve.ts')], outfile, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'error',
      banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
      nodePaths: fs.readdirSync(path.join(REPO, 'packages')).map((d) => path.join(REPO, 'packages', d, 'node_modules')).filter((d) => fs.existsSync(d)),
      plugins: [{ name: 'ours', setup(b) {
        // A file that reads what lies beside it still finds it from inside the one file.
        b.onLoad({ filter: /packages\/[^/]+\/src\/.*\.ts$/ }, ({ path: file }) => {
          const text = fs.readFileSync(file, 'utf8');
          if (!text.includes('import.meta.')) return null;
          const here = file.replace(root, REPO).replace('/src/', '/dist/').replace(/\.ts$/, '.js');
          return { loader: 'ts', contents: text.replaceAll('import.meta.url', JSON.stringify(pathToFileURL(here).href)).replaceAll('import.meta.dirname', JSON.stringify(path.dirname(here))).replaceAll('import.meta.filename', JSON.stringify(here)) };
        });
        b.onResolve({ filter: /^@intafaced\// }, ({ path: want }) => {
          const [, pkg, ...rest] = want.split('/');
          const dir = path.join(root, 'packages', pkg);
          const { exports: gives } = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
          const to = gives[rest.length ? `./${rest.join('/')}` : '.'] ?? { default: gives['./*'].default.replace('*', rest.join('/')) };
          return { path: path.join(dir, (to.default ?? to).replace('/dist/', '/src/').replace(/\.js$/, '.ts')) };
        });
      } }],
    });
    return outfile;
  };
  const built = spawnSync('pnpm', ['exec', 'turbo', 'run', 'build', '--filter=@intafaced/venue-practice...'], { encoding: 'utf8' });
  if (built.status !== 0) throw new Error(built.stdout.slice(-3000));
  const file = await bundle(MAIN, 'before');
  const { startPracticeServer } = await import(pathToFileURL(file).href);
  const begun = performance.now();
  const t = () => Math.round((performance.now() - begun) / 100) / 10;
  const asked = []; let turned = false; const line = [];
  const beside = async () => {
    const ws = new WebSocket('wss://api.hyperliquid.xyz/ws');
    const opened = await new Promise((done) => { ws.onopen = () => done(true); ws.onerror = () => done(false); ws.onclose = (e) => { line.push(`closed ${e.code} at ${t()}`); done(false); }; setTimeout(() => done(false), 10_000); });
    line.push(`open ${opened} at ${t()}`);
    ws.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.channel === 'post') line.push(`answer ${m.data.id} ${m.data.response.type} ${JSON.stringify(m.data.response.payload).length} at ${t()}`); else line.push(`${m.channel} ${JSON.stringify(m.data).slice(0, 80)} at ${t()}`); };
    for (let id = 1; opened && id <= 8 && ws.readyState === 1; id += 1) { ws.send(JSON.stringify({ method: 'post', id, request: { type: 'info', payload: { type: 'metaAndAssetCtxs' } } })); await wait(10_000); }
    ws.close();
  };
  const fetched = async (url, init) => {
    const { type, dex } = JSON.parse(init.body); const from = t();
    const res = await fetch(url, init).catch((e) => { asked.push([from, t(), type, dex ?? '', String(e.cause?.code ?? e.message)]); throw e; });
    asked.push([from, t(), type, dex ?? '', res.status, res.headers.get('retry-after')]);
    if (res.status === 429 && !turned) { turned = true; void beside(); }
    return res;
  };
  let listed = null;
  const { venue } = await (async () => {
    const started = startPracticeServer({ host: '127.0.0.1', port: 9300, appEnv: 'dev', chainId: 421_614, chain: null, file: path.join(out, 'accounts.sqlite'), candles: null, start: '10000', coins: null, dexs: ['xyz'], addresses: null, log: (l) => { if (l.level === 'warn') console.log(t(), JSON.stringify(l).slice(0, 300)); }, reader: { fetch: fetched } });
    return started;
  })();
  listed = t();
  let live = null;
  while (t() < 100) { const rows = (await venue.markets(null)).value; if (live === null && rows.length && rows.filter((m) => m.status === 'trading').length > rows.length * 0.9) live = t(); if (live !== null && !turned && t() > 30) break; await wait(500); }
  console.log(`RESULT listed after ${listed} s, live after ${live} s, asked ${asked.length}, turned away ${asked.filter((a) => a[4] === 429).length}`);
  console.log('ASKED', JSON.stringify(asked.slice(0, 40)));
  console.log('LINE', JSON.stringify(line));
  process.exit(0);
}
