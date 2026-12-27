// The practice exchange on the real market, main and this checkout: how long the first look at a market waits for its live book, what the
// whole process costs, and how many markets a second copy on the same address has no price for.
// books.mjs <out dir> | books.mjs one <bundle> <port> <dir>   (a child: answers {ask} over its channel)
import { fork, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

const ME = fileURLToPath(import.meta.url);
const at = (list, q) => { const s = [...list].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))]; };
const told = (list) => ({ of: list.length, p50: Math.round(at(list, 0.5)), p95: Math.round(at(list, 0.95)), most: Math.round(at(list, 1)) });

async function one(file, port, dir) {
  const { startPracticeServer } = await import(pathToFileURL(file).href);
  fs.mkdirSync(dir, { recursive: true });
  let minute = null;
  const warned = [];
  const started = await startPracticeServer({
    host: '127.0.0.1', port: Number(port), appEnv: 'dev', chainId: 421_614, chain: null, file: path.join(dir, 'accounts.sqlite'), candles: null,
    start: '10000', coins: null, dexs: ['xyz'], addresses: null,
    log: (line) => { if (line.msg === 'practice.minute') minute = line; else if (line.level === 'warn') warned.push(line.message ?? `${line.msg} ${line.coins}`); },
  });
  const { venue } = started;
  const list = async () => (await venue.markets(null)).value.filter((m) => m.kind === 'perpetual');
  const asks = {
    state: async () => { const all = await list(); return { markets: all.length, away: all.filter((m) => m.status !== 'trading').length, minute, warned: warned.length, said: warned.slice(-3) }; },
    cost: async () => { const c = process.cpuUsage(); return { cpuMs: (c.user + c.system) / 1000, rssMb: process.memoryUsage().rss / 2 ** 20, heapMb: process.memoryUsage().heapUsed / 2 ** 20, at: performance.now() }; },
    // Each market once, the ones that trade most first, as somebody who opens it.
    waits: async ({ together }) => {
      const day = new Map((await venue.perpetualPrices()).value.map((p) => [p.symbol, Number(p.dayVolume ?? 0n)]));
      const all = (await list()).filter((m) => m.status === 'trading').sort((a, b) => (day.get(b.symbol) ?? 0) - (day.get(a.symbol) ?? 0));
      const rows = [];
      const next = all.entries();
      const work = async () => {
        for (const [rank, { symbol }] of next) {
          const from = performance.now();
          const said = await venue.book(symbol, 20).then(() => 'live', (e) => e.refusal?.code ?? String(e));
          rows.push({ rank, symbol, ms: performance.now() - from, said });
          await wait(60);
        }
      };
      await Promise.all(Array.from({ length: together }, work));
      return rows;
    },
  };
  process.on('message', async ({ id, ask, ...more }) => process.send({ id, answer: await asks[ask](more) }));
  process.send({ ready: true });
}

const copies = [];
let port = 9300;
async function copy(file) {
  const dir = path.join(process.env.RUNNER_TEMP ?? '/tmp', `books-${port}`);
  const child = fork(ME, ['one', file, String(port++), dir], { execArgv: ['--max-semi-space-size=2', '--max-old-space-size=1536', '--expose-gc'], stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  const open = new Map();
  let ids = 0;
  const ready = new Promise((go) => child.on('message', (m) => { if (m.ready) go(); else { open.get(m.id)(m.answer); open.delete(m.id); } }));
  const ask = (what, more = {}) => new Promise((go) => { const id = ++ids; open.set(id, go); child.send({ id, ask: what, ...more }); });
  copies.push(child);
  await ready;
  return { ask, end: async () => { child.kill('SIGKILL'); await wait(200); } };
}
/** Until its prices are here, and no longer than a minute and a half. */
async function warm(c) {
  let last = null;
  const from = performance.now();
  for (let s = 0; s < 900; s += 1) { last = await c.ask('state'); if (last.away <= 2) break; await wait(100); }
  return { ...last, warmMs: Math.round(performance.now() - from) };
}

async function main(out) {
  fs.mkdirSync(out, { recursive: true });
  const REPO = process.cwd();
  const git = (...args) => { const r = spawnSync('git', args, { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); return r.stdout.trim(); };
  const other = (name, ref) => { const dir = path.join(REPO, `.${name}`); git('fetch', '-q', '--depth', '1', 'origin', ref); git('worktree', 'add', '-q', '--detach', dir, 'FETCH_HEAD'); return dir; };
  const [MAIN, BEFORE] = [other('main', 'main'), other('before', process.env.BEFORE)];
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
  const files = { main: await bundle(MAIN, 'main'), before: await bundle(BEFORE, 'before'), after: await bundle(REPO, 'after') };
  const all = { waits: [], cost: [], two: [] };
  const only = (process.env.BOOKS_ONLY || 'cost').split(',');

  if (only.includes('waits')) {
    console.log('\n== the first look at a market, in ms');
    for (const together of [1, 1, 1, 8]) {
      const c = await copy(files.after);
      const state = await warm(c);
      const rows = await c.ask('waits', { together });
      all.waits.push({ together, rows });
      const live = rows.filter((r) => r.said === 'live');
      const fresh = live.filter((r) => r.ms > 1);
      console.log(`${together} at once, ${state.warmMs} ms after it was up: ${state.markets} markets, read already ${live.length - fresh.length}, refused ${rows.length - live.length}`, 'asked for now', JSON.stringify(told(fresh.map((r) => r.ms))), 'of the 100 most traded', JSON.stringify(told(fresh.filter((r) => r.rank < 100).map((r) => r.ms))), 'slowest', fresh.sort((a, b) => b.ms - a.ms).slice(0, 5).map((r) => `${r.symbol} #${r.rank} ${Math.round(r.ms)}`).join(', '), rows.filter((r) => r.said !== 'live').map((r) => `${r.symbol} ${r.said}`).join(', '));
      await c.end();
      await wait(62_000);
    }
  }
  if (only.includes('cost')) {
    console.log('\n== one copy alone, a minute with nobody there');
    for (const name of ['main', 'before', 'after', 'after', 'before', 'main', 'main', 'before', 'after']) {
      const c = await copy(files[name]);
      const state = await warm(c);
      await wait(15_000);
      const a = await c.ask('cost');
      await wait(60_000);
      const b = await c.ask('cost');
      const row = { name, warmMs: state.warmMs, markets: state.markets, away: (await c.ask('state')).away, cpuMsAMinute: Math.round(((b.cpuMs - a.cpuMs) / (b.at - a.at)) * 60_000), rssMb: Math.round(b.rssMb), heapMb: Math.round(b.heapMb) };
      const { minute } = await c.ask('state');
      Object.assign(row, { messages: minute?.messages, subscriptions: minute?.subscriptions, books: minute?.books });
      all.cost.push(row);
      console.log(name.padEnd(7), JSON.stringify(row));
      await c.end();
      await wait(30_000);
    }
  }
  if (only.includes('two')) {
    console.log('\n== two copies on one address: markets without a price after a minute');
    for (const name of ['before', 'after', 'after', 'before', 'before', 'after']) {
      const first = await copy(files[name]);
      await warm(first);
      const second = await copy(files[name]);
      await wait(62_000);
      const row = { name, first: await first.ask('state'), second: await second.ask('state') };
      all.two.push(row);
      const say = ({ markets, away, minute }) => `${away} of ${markets} (subscriptions ${minute?.subscriptions}, books ${minute?.books ?? 'all'})`;
      console.log(name.padEnd(7), 'first', say(row.first), '| second', say(row.second));
      await first.end(); await second.end();
      await wait(62_000);
    }
  }
  if (only.includes('many')) {
    console.log('\n== four copies on one address, a quarter of a minute apart: markets without a price a minute after the last');
    all.many = [];
    for (const name of ['before', 'after', 'after', 'before']) {
      const here = [];
      for (let i = 0; i < 4; i += 1) { here.push(await copy(files[name])); await wait(15_000); }
      await wait(62_000);
      const row = { name, copies: await Promise.all(here.map((c) => c.ask('state'))) };
      all.many.push(row);
      console.log(name.padEnd(7), row.copies.map(({ away, minute, warned, said }) => `${away} (${minute?.subscriptions} asked for${warned ? `, warned ${warned}: ${String(said.at(-1)).slice(0, 160)}` : ''})`).join(' | '));
      for (const c of here) await c.end();
      await wait(62_000);
    }
  }
  fs.writeFileSync(path.join(out, 'books.json'), JSON.stringify(all));
}

const [what, ...rest] = process.argv.slice(2);
if (what === 'one') await one(...rest);
else {
  await main(what);
  for (const c of copies) c.kill('SIGKILL');
  process.exit(0);
}
