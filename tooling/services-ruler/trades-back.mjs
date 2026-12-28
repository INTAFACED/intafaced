// How long after a cut of the line its trades and the last price are back, and which trades of that time are missing, on the real exchange.
// trades-back.mjs <out dir> <cuts> <name=sha>...   A second line, never cut, says which trades there really were.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
import { inflateRawSync } from 'node:zlib';
const [out, cutsAsked, ...asked] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const REPO = process.cwd();
const run = (cmd, args) => { const r = spawnSync(cmd, args, { encoding: 'utf8' }); if (r.status !== 0) throw new Error((r.stdout + r.stderr).slice(-3000)); return r.stdout.trim(); };
run('pnpm', ['exec', 'turbo', 'run', 'build', '--filter=@intafaced/venue-practice...']);
const { resolveEsbuild } = await import(pathToFileURL(path.join(REPO, 'tooling/scripts/fast-emit-ts.mjs')).href);
const esbuild = resolveEsbuild(REPO);
const bundle = async (name, sha) => {
  const root = path.join(REPO, `.v-${name}`);
  run('git', ['fetch', '-q', '--depth', '1', 'origin', sha]);
  run('git', ['worktree', 'add', '-q', '--detach', root, 'FETCH_HEAD']);
  const outfile = path.join(REPO, `reader-${name}.mjs`);
  await esbuild.build({
    entryPoints: [path.join(root, 'packages/market-reader/src/index.ts')], outfile, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'error',
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    nodePaths: fs.readdirSync(path.join(REPO, 'packages')).map((d) => path.join(REPO, 'packages', d, 'node_modules')).filter((d) => fs.existsSync(d)),
    plugins: [{ name: 'ours', setup(b) {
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
  return (await import(pathToFileURL(outfile).href)).MarketReader;
};
const NEEDED = ['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'SUI', 'AVAX', 'LINK', 'ARB', 'AAVE', 'xyz:TSLA', 'xyz:NVDA', 'xyz:GOLD', 'xyz:AAPL'];
const all = [];
for (const [name, sha] of asked.map((one) => one.split('='))) {
  const MarketReader = await bundle(name, sha);
  let socket = null, url = null, cutAt = null, mine = null, frames = [];
  const told = new Map(), newest = new Map(), disorder = [], twice = [];
  const mark = (what, coin) => { if (mine && !(`${what} ${coin}` in mine)) mine[`${what} ${coin}`] = Math.round(performance.now() - cutAt); };
  const take = (coin, trades, missed) => {
    for (const t of trades) {
      const key = `${coin} ${t.id}`;
      if (told.has(key)) twice.push(key);
      told.set(key, missed);
      if (t.timeMs < (newest.get(coin) ?? 0)) disorder.push(key);
      newest.set(coin, Math.max(newest.get(coin) ?? 0, t.timeMs));
    }
    mark('running', coin);
    if (trades.length) mark('trade', coin);
  };
  const warned = [], names = new Map(), odd = []; let marks = 0, awayAt = [];
  const byName = (c, px) => names.set(c, [...(names.get(c) ?? []).slice(-5), { px: Number(px), at: performance.now() }]);
  const reader = new MarketReader({ dexs: ['xyz'], warn: (m) => warned.push(m), connect: (to) => {
    url = to; socket = new WebSocket(to);
    socket.addEventListener('message', ({ data }) => {
      const s = String(data);
      if (s.startsWith('{"channel":"fastAssetCtxs"')) { const d = JSON.parse(s).data; if (typeof d === 'string') for (const [c, q] of Object.entries(JSON.parse(inflateRawSync(Buffer.from(d, 'base64'))))) if (q?.markPx) byName(c, q.markPx); }
      if (s.startsWith('{"channel":"activeAssetCtx"')) { const d = JSON.parse(s).data; byName(d.coin, d.ctx.markPx); }
      if (!mine || !/^\{"channel":"(trades|subscriptionResponse)"/.test(s)) return;
      const { channel, data: d } = JSON.parse(s);
      if (channel === 'trades') frames.push(['trades', d[0]?.coin, d.length]);
      else if (d.subscription.type === 'trades') { frames.push(['answer', d.subscription.coin]); mark('answered', d.subscription.coin); }
    });
    return socket;
  }, events: {
    onBook: (b) => mark('book', b.coin), onPrices: (p) => { mark('price', p.coin); marks += 1; const q = names.get(p.coin); const off = q ? Math.min(...q.map((x) => Math.abs(Number(p.mark) / x.px - 1))) : null; if (off !== 0) odd.push([p.coin, off]); }, onAway: (c, why) => awayAt.push([c.length, why]),
    onTrades: (coin, trades) => take(coin, trades, false), onMissedTrades: (coin, trades) => take(coin, trades, true),
  } });
  const coins = (await reader.markets()).map((m) => m.coin);
  const needed = NEEDED.filter((c) => coins.includes(c));
  reader.followBooks?.(needed);
  reader.watch(coins);
  await wait(30_000);
  const real = new Map();
  let witness = null, witnessCut = 0;
  const see = () => {
    witness = new WebSocket(url);
    witness.onopen = () => needed.forEach((coin) => witness.send(JSON.stringify({ method: 'subscribe', subscription: { type: 'trades', coin } })));
    witness.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.channel === 'trades') for (const t of m.data) real.set(`${t.coin} ${t.tid}`, t.time); };
    witness.onclose = () => { witnessCut += 1; };
  };
  see();
  const alive = setInterval(() => witness.readyState === 1 && witness.send('{"method":"ping"}'), 20_000);
  await wait(40_000);
  for (let cut = 1; cut <= Number(cutsAsked); cut += 1) {
    mine = {}; frames = []; cutAt = performance.now();
    const from = Date.now();
    socket.close();
    await wait(65_000);
    const seen = mine; mine = null;
    const gap = needed.map((coin) => {
      const there = [...real].filter(([k, t]) => k.startsWith(`${coin} `) && t >= from - 2_000 && t < from + 30_000).map(([k]) => k);
      return [coin, there.length, there.filter((k) => !told.has(k)).length, there.filter((k) => told.get(k) === true).length];
    });
    const firsts = needed.map((coin) => frames.findIndex(([w, c]) => w === 'trades' && c === coin) - frames.findIndex(([w, c]) => w === 'answer' && c === coin));
    const row = { name, cut, from, seen, needed, coins: coins.length, gap, answeredFirst: firsts.filter((x) => x > 0).length, frames: frames.filter(([w]) => w === 'trades').slice(0, 40) };
    all.push(row);
    const t = (what, list) => { const v = list.map((c) => seen[`${what} ${c}`] ?? null); const have = v.filter((x) => x !== null).sort((a, b) => a - b); return `${have[Math.floor(have.length / 2)]}/${have.at(-1)} (${v.length - have.length} none)`; };
    console.log(name, 'cut', cut, '| BTC book', seen['book BTC'], 'price', seen['price BTC'], 'trade', seen['trade BTC'], '| needed p50/most: book', t('book', needed), 'price', t('price', needed), 'running', t('running', needed), 'answered', t('answered', needed), '| all answered', t('answered', coins), '| missing', gap.reduce((s, g) => s + g[2], 0), 'of', gap.reduce((s, g) => s + g[1], 0), 'shown late', gap.reduce((s, g) => s + g[3], 0), '| per market', gap.filter((g) => g[2]).map((g) => `${g[0]} ${g[2]}/${g[1]}`).join(', '));
  }
  console.log(name, 'told', marks, 'marks, not one that came by name', odd.length, 'most', Math.max(0, ...odd.map((x) => x[1] ?? 0)), 'without any', odd.filter((x) => x[1] === null).length, '| away', JSON.stringify(awayAt));
  console.log(name, 'told twice', twice.length, 'out of order', disorder.length, 'witness cut', witnessCut, 'warned', warned.length, JSON.stringify(warned.slice(-3)), JSON.stringify(reader.status()).slice(0, 250));
  all.push({ name, twice: twice.length, disorder: disorder.length, witnessCut, warned });
  clearInterval(alive); witness.close(); reader.close();
  fs.writeFileSync(path.join(out, 'cuts.json'), JSON.stringify(all));
  await wait(30_000);
}
process.exit(0);
