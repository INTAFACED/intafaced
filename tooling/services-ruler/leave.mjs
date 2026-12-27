// A book somebody leaves and opens again at once, with this checkout's reader on the real exchange: how long until the new one is there, and
// whether one is ever missing or older than that. leave.mjs <out dir>
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
const at = (list, q) => { const s = [...list].sort((a, b) => a - b); return s.length ? Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))]) : null; };
const told = (list) => `${list.length}: p50 ${at(list, 0.5)} p95 ${at(list, 0.95)} most ${at(list, 1)} ms`;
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
      entryPoints: [path.join(root, 'packages/market-reader/src/index.ts')], outfile, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'error',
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
  const { MarketReader } = await import(pathToFileURL(await bundle(REPO, 'after')).href);
  const waiting = new Map(); const warned = []; let away = 0;
  const reader = new MarketReader({ dexs: ['xyz'], warn: (m) => warned.push(m), events: {
    onBook: (b) => { waiting.get(b.coin)?.(b); }, onTrades: () => {}, onPrices: () => {}, onAway: (c, why) => { away += c.length; if (why) warned.push(`${c.length} away: ${why}`); } } });
  const coins = (await reader.markets()).map((m) => m.coin);
  reader.followBooks([]);
  reader.watch(coins);
  await wait(20_000);
  const book = (coin) => new Promise((done) => { const late = setTimeout(() => done(null), 5_000); waiting.set(coin, (b) => { clearTimeout(late); waiting.delete(coin); done(b); }); });
  for (let round = 1; round <= 3; round += 1) {
    const first = [], again = [], age = []; const none = [];
    for (let i = 0; i < coins.length; i += 4) {
      const some = coins.slice(i, i + 4);
      const get = async (into) => { const from = Date.now(); const got = await Promise.all(some.map(async (c) => [await book(c), Date.now() - from])); for (const [b, ms] of got) if (b === null) none.push(some.join(' ')); else { into.push(ms); if (into === again) age.push(from - b.timeMs); } };
      const one = get(first); reader.followBooks(some); await one;
      reader.followBooks([]);
      const two = get(again); reader.followBooks(some); await two;
      reader.followBooks([]);
      await wait(900);
    }
    console.log(`round ${round}: opened`, told(first), '| left and opened again at once', told(again), '| the new book\'s own time before that', told(age), '| never came', none.length, none.join(' '), '| away since the start', away);
    await wait(30_000);
  }
  console.log('warned', warned.length, JSON.stringify(warned.slice(-4)), JSON.stringify(reader.status()).slice(0, 300));
  reader.close();
  process.exit(0);
}
