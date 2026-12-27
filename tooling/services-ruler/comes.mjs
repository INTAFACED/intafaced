// After a cut, which of a market's two first messages comes second, its book or its price, and how long the next one of the other kind takes.
// That is how long main leaves a stop or a waiting order unjudged. comes.mjs <out dir>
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
  let socket = null;
  const { venue } = await startPracticeServer({
    host: '127.0.0.1', port: 9300, appEnv: 'dev', chainId: 421_614, chain: null, file: path.join(out, 'accounts.sqlite'), candles: null,
    start: '10000', coins: null, dexs: ['xyz'], addresses: null, log: () => {},
    reader: { connect: (url) => (socket = new WebSocket(url)) },
  });
  let seen = new Map();
  const losses = [];
  for (const [name, kind] of [['onBook', 'book'], ['onPrices', 'price']]) {
    const real = venue[name].bind(venue);
    venue[name] = (one) => { real(one); const c = seen.get(one.coin) ?? { book: [], price: [], marks: [] }; seen.set(one.coin, c); if (c[kind].length < 40) { c[kind].push(performance.now()); if (kind === 'price') c.marks.push(one.mark); } };
  }
  const away = venue.onAway.bind(venue);
  venue.onAway = (coins, why) => { away(coins, why); losses.push([Math.round(performance.now() / 1000), coins.length, why]); };
  const rows = [];
  await wait(45_000);
  const quiet = losses.length;
  await wait(300_000);
  console.log('markets lost by themselves in five quiet minutes', losses.length - quiet, JSON.stringify(losses.slice(quiet, quiet + 6)));
  for (let cut = 1; cut <= 6; cut += 1) {
    seen = new Map();
    const from = performance.now();
    socket.close();
    await wait(75_000);
    const second = { book: [], price: [] }; const changed = []; const back = [];
    for (const [coin, c] of seen) {
      if (!c.book.length || !c.price.length) continue;
      const kind = c.book[0] > c.price[0] ? 'book' : 'price';
      const other = kind === 'book' ? 'price' : 'book';
      const now = c[kind][0];
      back.push(now - from);
      const next = c[other].findIndex((t) => t > now);
      second[kind].push(next < 0 ? 75_000 : c[other][next] - now);
      if (kind === 'book' && next > 0 && c.marks[next] !== c.marks[next - 1]) changed.push(coin);
    }
    const row = { cut, markets: back.length, back: told(back), bookSecond: told(second.book), otherMarkByThen: changed.length, priceSecond: told(second.price), later: { overASecond: second.book.filter((ms) => ms > 1000).length, over5: second.book.filter((ms) => ms > 5000).length } };
    rows.push(row);
    console.log(JSON.stringify(row));
  }
  fs.writeFileSync(path.join(out, 'comes.json'), JSON.stringify({ rows, losses }, null, 1));
  process.exit(0);
}
