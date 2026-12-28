// The practice exchange on the real market with a connection that changes every few minutes, beside copies whose connection stays: do all of them hear the
// same books, prices and trades, do the same orders with the same stops and targets end the same way, and does one address stay below its limits meanwhile?
// Public prices and play money only. changeover-real.mjs <accounts|full> <out dir> <minutes>
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as wait } from 'node:timers/promises';

// `still`: as `full`, with connections that stay. `against`: as `accounts`, but nothing changes, and the second and third copy run the version of BEFORE.
const [asked, out, minutes] = [process.argv[2], process.argv[3], Number(process.argv[4])];
// `asis`: as `accounts`, but the first copy changes when it does on its own, after more than two hours, and the exchange ends the others' connection after about three.
const mode = asked === 'still' ? 'full' : asked === 'asis' ? 'accounts' : asked;
const REPO = process.cwd();
const CHAIN = 421_614;
fs.mkdirSync(out, { recursive: true });
const at = (list, q) => { const s = [...list].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null; };
const told = (list) => ({ of: list.length, p50: Math.round(at(list, 0.5)), p95: Math.round(at(list, 0.95)), most: Math.round(at(list, 1)) });

async function bundle(root, name) {
  const { resolveEsbuild } = await import(pathToFileURL(path.join(REPO, 'tooling/scripts/fast-emit-ts.mjs')).href);
  const outfile = path.join(REPO, `changeover-real-${name}.mjs`);
  const src = path.join(root, 'packages/venue-practice/src');
  await resolveEsbuild(REPO).build({
    stdin: {
      contents: `export { startPracticeServer, PRACTICE_VENUE_ID } from './serve.ts';
export { practiceTypedData } from './signing.ts';
export { parseAmount, formatAmount } from '@intafaced/ledger-client/money';
export { privateKeyToAccount } from 'viem/accounts';
export { keccak256, toHex } from 'viem';`,
      resolveDir: src, loader: 'ts', sourcefile: path.join(src, 'changeover-real-entry.ts'),
    },
    outfile, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'error',
    banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
    nodePaths: fs.readdirSync(path.join(REPO, 'packages')).map((d) => path.join(REPO, 'packages', d, 'node_modules')).filter((d) => fs.existsSync(d)),
    plugins: [{ name: 'ours', setup(b) {
      b.onLoad({ filter: /packages\/[^/]+\/src\/.*\.ts$/ }, ({ path: file }) => {
        if (!fs.existsSync(file)) return null;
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
  return import(pathToFileURL(outfile).href);
}
const built = spawnSync('pnpm', ['exec', 'turbo', 'run', 'build', '--filter=@intafaced/venue-practice...'], { encoding: 'utf8' });
if (built.status !== 0) throw new Error(built.stdout.slice(-3000));
const { startPracticeServer, PRACTICE_VENUE_ID, practiceTypedData, parseAmount, formatAmount, privateKeyToAccount, keccak256, toHex } = await bundle(REPO, 'here');
let before = startPracticeServer;
if (asked === 'against') {
  const git = (...args) => { const r = spawnSync('git', args, { encoding: 'utf8' }); if (r.status !== 0) throw new Error(r.stderr); };
  git('fetch', '-q', '--depth', '1', 'origin', process.env.BEFORE);
  git('worktree', 'add', '-q', '--detach', path.join(REPO, '.before'), 'FETCH_HEAD');
  before = (await bundle(path.join(REPO, '.before'), 'before')).startPracticeServer;
}
const plain = (amount) => formatAmount(amount).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '');
const num = (amount) => Number(formatAmount(amount));

const ask = async (body) => (await fetch('https://api.hyperliquid.xyz/info', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json();
const listed = [];
for (const dex of ['', 'xyz']) {
  const [{ universe }, ctxs] = await ask({ type: 'metaAndAssetCtxs', dex });
  universe.forEach((u, i) => { if (!u.isDelisted && Number(ctxs[i].openInterest) > 0) listed.push({ name: u.name, dex, volume: Number(ctxs[i].dayNtlVlm) }); });
}
listed.sort((a, b) => b.volume - a.volume);
const top = (dex, n) => listed.filter((c) => c.dex === dex).slice(0, n).map((c) => c.name);

// Every connection, what it holds, and what the exchange says no to.
const held = new Map();
let mostOpen = 0;
const holding = [];
const refusals = [];
const wire = [];
/** Each market's own prices around a full hour, as each connection brought them. */
const atHour = [];
const connectFor = (v) => (url) => {
  const ws = new WebSocket(url);
  const line = { no: v.lines.length + 1, made: Date.now(), opened: null, handedOver: null, ended: null, by: null, messages: 0 };
  v.lines.push(line);
  const own = new Set();
  held.set(line, own);
  mostOpen = Math.max(mostOpen, held.size);
  const end = (by) => { if (line.ended === null) { line.ended = Date.now(); line.by = by; held.delete(line); } };
  const socket = {
    send: (data) => { if (data.includes('"l2"')) wire.push([Date.now(), v.name, line.no, 'asks', data.replace(/[{}"]/g, '').slice(0, 90)]); if (line.handedOver === null && line.opened !== null && data.includes('"unsubscribe"') && data.includes('"assetCtxs"')) line.handedOver = Date.now(); ws.send(data); },
    close: () => { end('us'); ws.close(); },
    onopen: null, onmessage: null, onclose: null, onerror: null,
  };
  ws.onopen = () => { line.opened = Date.now(); socket.onopen?.(); };
  ws.onmessage = ({ data }) => {
    line.messages += 1;
    if (data.startsWith('{"channel":"activeAssetCtx"') && (Date.now() + 4_000) % 3_600_000 < 8_000) { const { coin, ctx } = JSON.parse(data).data; atHour.push([Date.now(), v.name, line.no, `${coin}-PERP`, ctx.oraclePx, ctx.funding]); }
    if (data.startsWith('{"channel":"l2"') && data.includes('"s":')) wire.push([Date.now(), v.name, line.no, 'whole', data.slice(0, 90)]);
    if (data.startsWith('{"channel":"subscriptionResponse"')) {
      if (data.includes('"l2"')) wire.push([Date.now(), v.name, line.no, 'confirms', data.replace(/[{}"]/g, '').slice(29, 130)]);
      const { method, subscription: s } = JSON.parse(data).data;
      own[method === 'subscribe' ? 'add' : 'delete'](`${s.type}:${s.c ?? s.coin ?? s.dex ?? ''}`);
      holding.push([Date.now(), [...held.values()].reduce((sum, one) => sum + one.size, 0)]);
    } else if (data.startsWith('{"channel":"error"')) { refusals.push(`${v.name} ${data.slice(0, 160)}`); wire.push([Date.now(), v.name, line.no, 'refuses', data.slice(0, 140)]); }
    socket.onmessage?.({ data });
  };
  ws.onclose = (e) => { end(`exchange ${e.code} ${e.reason}`); socket.onclose?.(); };
  ws.onerror = () => socket.onerror?.();
  return socket;
};

const CHANGE = mode === 'full' ? 240_000 : 110_000;
const coins = mode === 'full' ? null : [...top('', 28), ...top('xyz', 12)];
const names = mode === 'full' ? ['one', 'two'] : ['turns', 'stays', 'other'];
const venues = [];
for (const [i, name] of names.entries()) {
  const v = { name, lines: [], away: [], warned: [], books: new Map(), marks: new Map(), trades: new Map(), last: new Map(), mark: new Map(), minute: null };
  const changes = asked === 'full' || (asked === 'accounts' && i === 0);
  const started = await (i === 0 ? startPracticeServer : before)({
    host: '127.0.0.1', port: 9400 + i, appEnv: 'dev', chainId: CHAIN, chain: null, file: path.join(out, `${name}.sqlite`), candles: null,
    start: '10000', coins, dexs: ['xyz'], addresses: null,
    reader: { connect: connectFor(v), ...(asked === 'asis' && i === 0 ? {} : { changeAfterMs: changes ? CHANGE : 86_400_000 }) },
    log: (line) => { if (line.msg === 'practice.minute') v.minute = line; else if (line.msg === 'practice.prices_away') v.away.push({ at: Date.now(), ...line }); else if (line.level === 'warn') v.warned.push({ at: Date.now(), said: line.message ?? line.msg }); },
  });
  v.venue = started.venue;
  venues.push(v);
  await wait(mode === 'full' ? 40_000 : 5_000);
}
const watched = (mode === 'full' ? [...top('', 16), ...top('xyz', 6)] : [...top('', 9), ...top('xyz', 3)]).map((c) => `${c}-PERP`);
const markets = new Map((await venues[0].venue.markets(null)).value.filter((m) => m.kind === 'perpetual').map((m) => [m.symbol, m]));
for (const s of watched) if (!markets.has(s)) throw new Error(`${s} is not here: ${[...markets.keys()].slice(0, 20)}`);
const levels = (side) => side.map((l) => `${plain(l.price)}x${plain(l.amount)}`).join(' ');
for (const v of venues) {
  for (const s of watched) {
    const [books, trades] = [[], []];
    v.books.set(s, books); v.trades.set(s, trades); v.marks.set(s, []);
    v.venue.watchBook(s, 5, {
      onBook: ({ value }) => { const one = { at: Date.now(), said: `${levels(value.bids)} | ${levels(value.asks)}` }; books.push(one); v.last.set(s, one); },
      onRefusal: (r) => books.push({ at: Date.now(), refused: r.code }),
    });
    v.venue.watchTrades(s, { onTrades: (prints) => trades.push(...prints.map((p) => ({ at: Date.now(), id: p.tradeId }))), onRefusal: (r) => trades.push({ at: Date.now(), refused: r.code }) });
  }
  v.venue.watchMarks({
    onMarks: ({ value }) => { for (const { symbol, mark } of value.marks) { const all = v.marks.get(symbol); if (!all) continue; const said = plain(mark); all.push({ at: Date.now(), said }); v.mark.set(symbol, said); } },
    onRefusal: (r) => { for (const all of v.marks.values()) all.push({ at: Date.now(), refused: r.code }); },
  });
}
await wait(15_000);
const began = Date.now();
const until = began + minutes * 60_000;
console.log(`${mode}: ${markets.size} markets, ${watched.length} watched, a change every ${CHANGE / 1000} s, for ${minutes} minutes`);

// The same orders in every copy, each at a moment in which all of them hear the same book and mark.
const rounds = [];
const people = [];
let words = 0;
const DISTANCES = [0.0003, 0.0007, 0.0015, 0.004];
const newPerson = (symbol, side, far) => {
  const wallet = privateKeyToAccount(keccak256(toHex(`changeover test ${process.env.GITHUB_RUN_ID ?? ''} ${(words += 1)}`)));
  return { symbol, side, far, wallet, account: { venueId: PRACTICE_VENUE_ID, owner: wallet.address, subAccount: null }, signer: { role: 'owner', address: wallet.address }, no: 0, open: null, busy: false, since: 0 };
};
if (mode !== 'full') for (const s of watched) for (const side of ['buy', 'sell']) for (const far of DISTANCES) people.push(newPerson(s, side, far));
const sameNow = (s) => venues.every((v) => v.last.get(s)?.said === venues[0].last.get(s)?.said && v.mark.get(s) === venues[0].mark.get(s));
const troubles = new Map();
const trouble = (what) => troubles.set(what, (troubles.get(what) ?? 0) + 1);
async function begin(p) {
  const m = markets.get(p.symbol);
  const mark = Number(venues[0].mark.get(p.symbol));
  if (!mark) return;
  const decimals = (plain(m.tickSize).split('.')[1] ?? '').length;
  const price = (x) => parseAmount(String(Number(Number(x.toPrecision(5)).toFixed(decimals))));
  const lot = (plain(m.lotSize).split('.')[1] ?? '').length;
  const amount = parseAmount(String(Number((Math.ceil((400 / mark) * 10 ** lot) / 10 ** lot).toFixed(lot))));
  const [up, other] = [p.side === 'buy' ? 1 : -1, p.side === 'buy' ? 'sell' : 'buy'];
  const key = `round:${p.wallet.address.slice(2, 12)}:${(p.no += 1)}`;
  const order = { kind: 'place_order', symbol: p.symbol, amount, type: 'market', timeInForce: 'IOC', builderFee: null };
  const exit = (role, x, worst) => ({ ...order, side: other, price: price(x * worst), reduceOnly: true, trigger: { price: price(x), source: 'mark', role }, clientOrderKey: `${key}:${role}`, parentClientOrderKey: key });
  const orders = [
    { ...order, side: p.side, price: price(mark * (1 + 0.02 * up)), reduceOnly: false, clientOrderKey: key },
    exit('stop_loss', mark * (1 - p.far * up), 1 - 0.05 * up),
    exit('take_profit', mark * (1 + p.far * up), 1 - 0.05 * up),
  ];
  const signed = await Promise.all(venues.map(async (v) => {
    const prepared = await v.venue.prepare(p.account, p.signer, { kind: 'place_orders', actionKey: key, orders });
    return [prepared, { digest: prepared.digest, signature: await p.wallet.signTypedData(practiceTypedData(PRACTICE_VENUE_ID, CHAIN, prepared)), signedBy: p.wallet.address }];
  }));
  for (let go = 0; !sameNow(p.symbol); go += 1) { if (go > 400) return trouble('never the same at once'); await wait(3); }
  const outcomes = await Promise.all(venues.map((v, i) => v.venue.submit(...signed[i])));
  const legs = outcomes.map((o) => JSON.stringify((o.legs ?? [o]).map((l) => l.accepted ?? o.reason)));
  if (legs.some((l) => l !== legs[0])) trouble(`answered differently: ${legs.join(' / ')}`);
  p.open = { key, at: Date.now() };
  p.since = 0;
}
const facts = (f) => ({ side: f.side, price: plain(f.price), amount: plain(f.amount), fee: plain(f.venueFee), result: f.realisedPnl === null ? null : plain(f.realisedPnl), at: f.filledAt.getTime() });
const shown = ({ at: _, ...f }) => JSON.stringify(f);
async function look(p) {
  if (p.busy) return;
  p.busy = true;
  try {
    if (p.open === null) { if (Date.now() < until - 20_000) await begin(p); return; }
    const standing = await Promise.all(venues.map(async (v) => (await v.venue.positions(p.account)).value.some((x) => x.symbol === p.symbol)));
    if (standing.every((one) => one)) return;
    if (standing.some((one) => one) && Date.now() - (p.since ||= Date.now()) < 60_000) return;
    const fills = await Promise.all(venues.map(async (v) => (await v.venue.fills(p.account, new Date(p.open.at - 5_000))).value.filter((f) => f.filledAt.getTime() >= p.open.at - 300).map(facts).sort((a, b) => a.at - b.at)));
    rounds.push({ symbol: p.symbol, side: p.side, far: p.far, at: p.open.at, fills, apart: standing.some((one) => one) });
    if (standing.some((one) => one)) people.splice(people.indexOf(p), 1, newPerson(p.symbol, p.side, p.far));
    else p.open = null;
  } catch (error) { trouble(String(error?.refusal?.code ?? error?.stack ?? error).slice(0, 200)); await wait(1_000); } finally { p.busy = false; }
}
const problems = [];
process.on('uncaughtException', (e) => problems.push(String(e?.stack ?? e).slice(0, 400)));
process.on('unhandledRejection', (e) => problems.push(String(e?.stack ?? e).slice(0, 400)));
while (Date.now() < until) { for (const p of people) void look(p); await wait(700); }
await wait(8_000);

// The accounts at the end, each read at a moment in which all copies hear the same mark.
const ends = [];
for (const p of people) {
  for (let go = 0; !sameNow(p.symbol) && go < 1_000; go += 1) await wait(3);
  const states = await Promise.all(venues.map(async (v) => {
    const [balances, positions, orders] = await Promise.all([v.venue.balances(p.account), v.venue.positions(p.account), v.venue.openOrders(p.account)]);
    return JSON.stringify([balances.value.map((b) => [b.asset, plain(b.total)]), positions.value.map((x) => [x.symbol, x.side, plain(x.size), plain(x.entryPrice)]), orders.value.map((o) => [o.symbol, o.side, plain(o.amount), o.trigger ? plain(o.trigger.price) : null]).sort()]);
  }));
  // What each hour that struck meanwhile was charged at, on the position of that moment.
  const paid = await Promise.all(venues.map(async (v) => (await v.venue.fundingPayments(p.account, new Date(began - 60_000))).value.map(({ paymentId: _id, ...x }) => JSON.stringify(x, (_, one) => (typeof one === 'bigint' ? plain(one) : one))).sort()));
  ends.push({ symbol: p.symbol, rounds: p.no, states, paid });
}

const handed = venues.map((v) => v.lines.filter((l) => l.handedOver !== null));
const near = (ms) => handed.flat().some((l) => ms >= l.handedOver - 2_000 && ms <= (l.ended ?? l.handedOver) + 2_000);
const report = { mode, minutes, venues: venues.map((v, i) => ({
  name: v.name, changes: handed[i].length, away: v.away, warned: v.warned, minute: v.minute && { subscriptions: v.minute.subscriptions, books: v.minute.books, messages: v.minute.messages, restarts: v.minute.restarts, changes: v.minute.changes },
  openToChange: told(handed[i].map((l) => l.handedOver - (v.lines[v.lines.indexOf(l) + 1]?.opened ?? NaN)).filter((x) => !Number.isNaN(x))),
  changeToEnd: told(handed[i].filter((l) => l.ended).map((l) => l.ended - l.handedOver)),
  lines: v.lines,
})), held: (() => { const x = holding.filter(([ms]) => ms >= began); const most = (list) => list.reduce((m, [, n]) => Math.max(m, n), 0); return { mostNearAChange: most(x.filter(([ms]) => near(ms))), mostElsewhere: most(x.filter(([ms]) => !near(ms))), before: holding.filter(([ms]) => ms < began).at(-1)?.[1] }; })(), mostOpen, refusals: refusals.slice(0, 20), refused: refusals.length, troubles: [...troubles], problems };

const hears = (a, b) => {
  // What `a` was told, and how much later or never `b`.
  const rows = { books: 0, booksMissing: 0, booksMissingNear: 0, late: [], lateNear: [], trades: 0, tradesMissing: 0, tradesMissingNear: 0, stretches: [], markSteps: 0, markStepsMissing: 0, markStepsMissingAt: [], tradesMissingAt: [], markBack: 0, markLater: [], markApart: [], markApartNear: [] };
  for (const s of watched) {
    const [from, to] = [began, until - 5_000];
    // The five best steps of each side with their sizes are hardly ever the same twice, so they name the book.
    const [x, y] = [a.books.get(s).filter((e) => !e.refused), b.books.get(s).filter((e) => !e.refused)];
    const seen = new Map();
    y.forEach((e) => (seen.get(e.said) ?? seen.set(e.said, []).get(e.said)).push(e.at));
    for (const e of x) {
      if (e.at < from || e.at > to) continue;
      rows.books += 1;
      const when = seen.get(e.said)?.reduce((best, ms) => (Math.abs(ms - e.at) < Math.abs(best - e.at) ? ms : best));
      if (when === undefined || Math.abs(when - e.at) > 60_000) { rows.booksMissing += 1; if (near(e.at)) rows.booksMissingNear += 1; const last = rows.stretches.at(-1); if (last?.symbol === s && e.at - last.to < 5_000) { last.to = e.at; last.n += 1; } else rows.stretches.push({ symbol: s, from: e.at, to: e.at, n: 1 }); }
      else (near(e.at) ? rows.lateNear : rows.late).push(Math.max(0, when - e.at));
    }
    const ids = new Set(b.trades.get(s).map((t) => t.id));
    for (const t of a.trades.get(s)) if (!t.refused && t.at >= from && t.at <= to) { rows.trades += 1; if (!ids.has(t.id)) { rows.tradesMissing += 1; if (rows.tradesMissingAt.length < 200) rows.tradesMissingAt.push([s, t.at]); if (near(t.at)) rows.tradesMissingNear += 1; } }
    // Each step of the mark: how much earlier or later `b` said it, or that it never did, and whether one of them ever went back to the step before.
    const steps = (v) => v.marks.get(s).filter((e) => !e.refused).filter((e, i, l) => i === 0 || e.said !== l[i - 1].said);
    const [p, q] = [steps(a), steps(b)];
    for (const e of p) {
      if (e.at < from || e.at > to) continue;
      rows.markSteps += 1;
      const when = q.filter((o) => o.said === e.said && Math.abs(o.at - e.at) < 6_000).reduce((best, o) => (best === null || Math.abs(o.at - e.at) < Math.abs(best - e.at) ? o.at : best), null);
      if (when === null) { rows.markStepsMissing += 1; if (rows.markStepsMissingAt.length < 200) rows.markStepsMissingAt.push([s, e.at, near(e.at)]); } else rows.markLater.push(when - e.at);
    }
    rows.markBack += p.filter((e, i) => i > 1 && e.said === p[i - 2].said && e.at - p[i - 1].at < 1_000).length;
    // How long the two marks say something different at a stretch.
    const all = [...a.marks.get(s).filter((e) => !e.refused).map((e) => ({ ...e, who: 0 })), ...b.marks.get(s).filter((e) => !e.refused).map((e) => ({ ...e, who: 1 }))].sort((p, q) => p.at - q.at);
    const now = [null, null]; let since = null;
    for (const e of all) { now[e.who] = e.said; if (now[0] === null || now[1] === null) continue; if (now[0] !== now[1]) since ??= e.at; else if (since !== null) { if (since >= from && e.at <= to) (near(since) ? rows.markApartNear : rows.markApart).push(e.at - since); since = null; } }
  }
  return { ...rows, markLater: { p5: at(rows.markLater, 0.05), p50: at(rows.markLater, 0.5), p95: at(rows.markLater, 0.95) }, late: told(rows.late), lateNear: told(rows.lateNear), markApart: told(rows.markApart), markApartNear: told(rows.markApartNear) };
};
const alone = (v) => {
  const rows = { olderBooks: 0, tradesTwice: 0, refused: 0, markSteps: 0 };
  const guide = venues.find((one) => one !== v);
  for (const s of watched) {
    const books = v.books.get(s);
    rows.refused += books.filter((e) => e.refused && e.at >= began).length;
    const said = books.filter((e) => !e.refused);
    // Each book has its place in what another copy was told. It never goes back to one that came before the last.
    const place = new Map();
    guide.books.get(s).filter((e) => !e.refused).forEach((e, i) => place.set(e.said, place.has(e.said) ? null : i));
    let last = -1;
    for (const e of said) { const i = place.get(e.said); if (i === undefined || i === null) continue; if (i < last) rows.olderBooks += 1; last = Math.max(last, i); }
    const ids = v.trades.get(s).filter((t) => !t.refused).map((t) => t.id);
    rows.tradesTwice += ids.length - new Set(ids).size;
    const marks = v.marks.get(s).filter((e) => !e.refused && e.at >= began);
    rows.markSteps += marks.filter((e, i) => i > 0 && e.said !== marks[i - 1].said).length;
  }
  return rows;
};
report.alone = Object.fromEntries(venues.map((v) => [v.name, alone(v)]));
report.hears = mode === 'full' ? { 'one → two': hears(venues[0], venues[1]), 'two → one': hears(venues[1], venues[0]) }
  : { 'stays → turns': hears(venues[1], venues[0]), 'stays → other': hears(venues[1], venues[2]), 'other → turns': hears(venues[2], venues[0]), 'other → stays': hears(venues[2], venues[1]) };
if (mode !== 'full') {
  const pair = (i, j, some) => {
    const list = rounds.filter(some);
    const same = list.filter((r) => !r.apart && r.fills[i].map(shown).join() === r.fills[j].map(shown).join());
    const differ = list.filter((r) => !same.includes(r));
    const exits = list.filter((r) => r.fills[i].length > 1 && r.fills[j].length > 1).map((r) => [r.fills[i].at(-1), r.fills[j].at(-1)]);
    return { rounds: list.length, same: same.length, apart: list.filter((r) => r.apart && (r.fills[i].length !== r.fills[j].length)).length, exitMsApart: told(exits.map(([x, y]) => Math.abs(x.at - y.at))), exitBpsApart: exits.length ? Number(Math.max(...exits.map(([x, y]) => Math.abs(x.price / y.price - 1) * 1e4)).toFixed(3)) : null, differ: differ.slice(0, 6).map((r) => ({ symbol: r.symbol, at: r.at, a: r.fills[i], b: r.fills[j] })) };
  };
  const during = (r) => r.fills.some((f) => f.slice(1).some((x) => near(x.at)));
  const over = (r) => handed[0].some((l) => l.handedOver > r.at && l.handedOver < Math.max(...r.fills.flat().map((x) => x.at)));
  report.rounds = {
    all: { 'turns = stays': pair(0, 1, () => true), 'other = stays': pair(2, 1, () => true) },
    'the stop or target went off during a change': { 'turns = stays': pair(0, 1, during), 'other = stays': pair(2, 1, during) },
    'the stop was open over a change': { 'turns = stays': pair(0, 1, over), 'other = stays': pair(2, 1, over) },
    entriesDiffer: rounds.filter((r) => new Set(r.fills.map((f) => shown(f[0] ?? {}))).size > 1).length,
    twoExits: rounds.filter((r) => r.fills.some((f) => f.length > 2)).length,
  };
  report.ends = { people: ends.length, 'turns = stays': ends.filter((e) => e.states[0] === e.states[1]).length, 'other = stays': ends.filter((e) => e.states[2] === e.states[1]).length, charges: { turns: ends.reduce((n, e) => n + e.paid[0].length, 0), stays: ends.reduce((n, e) => n + e.paid[1].length, 0), other: ends.reduce((n, e) => n + e.paid[2].length, 0), 'turns = stays': ends.filter((e) => e.paid[1].length && e.paid[0].join() === e.paid[1].join()).length, 'other = stays': ends.filter((e) => e.paid[1].length && e.paid[2].join() === e.paid[1].join()).length, differ: ends.filter((e) => new Set(e.paid.map((x) => x.join())).size > 1).slice(0, 8).map((e) => e.paid) }, some: ends.filter((e) => e.states[0] !== e.states[1]).slice(0, 4) };
}
fs.writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 1));
fs.writeFileSync(path.join(out, 'rounds.json'), JSON.stringify(rounds));
fs.writeFileSync(path.join(out, 'wire.json'), JSON.stringify(wire));
fs.writeFileSync(path.join(out, 'hour.json'), JSON.stringify({ atHour, paid: ends.map(({ symbol, paid }) => ({ symbol, paid })) }));
const { venues: said, ...rest } = report;
console.log(JSON.stringify({ venues: said.map(({ lines, ...v }) => ({ ...v, away: v.away.length, warned: v.warned.slice(0, 5), endedBy: [...new Set(lines.map((l) => l.by))] })), ...rest }, null, 1));
process.exit(0);
