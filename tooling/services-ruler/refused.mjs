// What becomes of the markets whose trades the real exchange refuses at a start, because this address already holds many subscriptions.
// refused.mjs <out dir> <rounds> <name=sha>
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';
const [out, roundsAsked, ...asked] = process.argv.slice(2);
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

const [name, sha] = asked[0].split('=');
const MarketReader = await bundle(name, sha);
const HELD = 560;
const rows = [];
for (let round = 1; round <= Number(roundsAsked); round += 1) {
  let startedAt = null, url = null, sockets = 0;
  const seen = { answered: new Map(), errors: {}, sent: [], heard: new Map() };
  const since = () => Math.round(performance.now() - startedAt);
  const warned = [];
  const names = await (async () => { const r = new MarketReader({ dexs: ['xyz'], warn: () => {}, events: {} }); const m = (await r.markets()).map((x) => x.coin); r.close(); return m; })();
  let held = null;
  const connect = (to) => {
    url = to; sockets += 1;
    const socket = new WebSocket(to);
    const send = socket.send.bind(socket);
    socket.send = (text) => { const m = JSON.parse(text); if (m.method !== 'ping') seen.sent.push([since(), m.method, m.subscription.type, m.subscription.coin ?? '']); send(text); };
    socket.addEventListener('message', ({ data }) => {
      const s = String(data);
      if (!/^\{"channel":"(error|subscriptionResponse)"/.test(s)) return;
      const { channel, data: d } = JSON.parse(s);
      if (channel === 'error') { const k = String(d).slice(0, 60); (seen.errors[k] ??= []).push(since()); }
      else if (d.method === 'subscribe') seen.answered.set(`${d.subscription.type} ${d.subscription.coin ?? d.subscription.c ?? ''}`, since());
    });
    return socket;
  };
  // the exchange's address is only named in the reader, so one that follows nothing much says it
  startedAt = performance.now();
  { const probe = new MarketReader({ dexs: [], warn: () => {}, connect, events: { onBook() {}, onTrades() {}, onPrices() {}, onAway() {} } }); probe.watch(['BTC']); while (url === null) await wait(100); await wait(1_500); probe.close(); }
  let took = 0;
  held = new WebSocket(url);
  await new Promise((done) => { held.onopen = done; });
  held.onmessage = ({ data }) => { if (String(data).startsWith('{"channel":"subscriptionResponse"')) took += 1; };
  const own = names.filter((c) => !c.includes(':'));
  const want = ['bbo', 'activeAssetCtx', 'trades', 'l2Book'].flatMap((type) => own.map((coin) => ({ type, coin }))).slice(0, HELD);
  for (const subscription of want) { held.send(JSON.stringify({ method: 'subscribe', subscription })); await wait(12); }
  await wait(4_000);
  seen.answered.clear(); seen.errors = {}; seen.sent = []; sockets = 0; startedAt = performance.now();
  const reader = new MarketReader({ dexs: ['xyz'], warn: (m) => warned.push(m), connect, events: {
    onBook() {}, onPrices() {}, onAway() {}, onTrades: (coin) => { if (!seen.heard.has(coin)) seen.heard.set(coin, since()); } } });
  reader.followBooks?.(['BTC', 'ETH', 'SOL']);
  reader.watch(names);
  await wait(13_000);
  const has = () => names.filter((c) => seen.answered.has(`trades ${c}`)).length;
  const at13 = has(); const missing = names.filter((c) => !seen.answered.has(`trades ${c}`));
  held.close();
  await wait(50_000);
  const row = { name, round, markets: names.length, blocked: took, answeredAt13s: at13, answeredAt63s: has(), refusals: Object.fromEntries(Object.entries(seen.errors).map(([k, v]) => [k, [v.length, v[0], v.at(-1)]])),
    refusedHeardLater: missing.filter((c) => seen.heard.has(c)).length, refused: missing.length, lastAnswered: Math.max(...missing.map((c) => seen.answered.get(`trades ${c}`) ?? -1)), sent: seen.sent.length, sockets, warned: warned.map((w) => w.slice(0, 160)) };
  rows.push(row); console.log(JSON.stringify(row));
  reader.close(); fs.writeFileSync(path.join(out, `${name}.json`), JSON.stringify(rows));
  await wait(20_000);
}
process.exit(0);
