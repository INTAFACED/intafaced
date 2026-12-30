// Followed real traders on svc-follow's own code, asked as often as svc-trade asks. At the end the exchange itself is asked, past the reader. Prints no address.
import { readFileSync, writeFileSync, rmSync, appendFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { setTimeout as sleep } from 'node:timers/promises';
const { ROOT, OUT, PG, MINUTES = '30', TRADERS = '10', CUTS = '' } = process.env;
const [MIN, N] = [Number(MINUTES), Number(TRADERS)],
  R = ROOT + '/',
  F = R + 'services/svc-follow/dist/',
  need = createRequire(R + 'services/svc-follow/package.json');
const { Follows } = await import(F + 'follows.js'),
  { Source } = await import(F + 'source.js'),
  { openDatabase } = await import(F + 'store.js');
const { applyMigrations } = await import(need.resolve('@intafaced/db')),
  { termsSchema } = await import(need.resolve('@intafaced/follow-contract'));
const { AddressReader } = await import(R + 'packages/address-reader/dist/index.js');
const name = 'feed_' + Date.now(),
  admin = openDatabase(PG + 'postgres', 1);
await admin.unsafe('CREATE DATABASE ' + name);
await admin.end();
const sql = openDatabase(PG + name, 5);
await applyMigrations(sql, { schema: 'follow', dir: R + 'services/svc-follow/drizzle', log: () => undefined });
const reader = new AddressReader({ allowance: { room: async () => undefined, held: () => undefined } });
const seen = await reader.traders(['BTC', 'ETH', 'SOL', 'HYPE', 'XRP', 'DOGE', 'ZEC', 'LINK', 'SUI', 'AVAX']);
reader.close();
const picks = Array.from({ length: N }, (_, i) => seen[Math.floor(seen.length * (0.45 + (0.45 * (i + 0.5)) / N))]);
const warns = {},
  follows = new Follows({
    sql,
    source: new Source('http://127.0.0.1:4899'),
    appFeeBps: 25n * 10n ** 17n,
    warn: (w) => (warns[w] = (warns[w] ?? 0) + 1),
  });
const st = [];
for (const address of picks) {
  const id = randomUUID();
  st.push({
    id,
    address,
    held: new Map(),
    asks: 0,
    refused: 0,
    blindMost: 0,
    lastOk: Date.now(),
    over: null,
    orders: 0,
    blindOrders: 0,
    twice: 0,
    slow: [],
    sent: new Set(),
  });
  await sql`INSERT INTO follows (id,person,address,look,terms,verdict,few,says) VALUES (${id},${randomUUID()},${address},${randomUUID()},${sql.json({ ...termsSchema.parse({}), stop: '0.05', mostLeverage: '5', mostPerMarket: '1', share: '1' })},'less',false,'x')`;
}
const t0 = Date.now(),
  end = t0 + MIN * 60_000;
// "4:0,9:45" = after 4 minutes one cut, after 9 minutes away for 45 seconds.
const cuts = CUTS.split(',')
  .filter(Boolean)
  .map((one) => one.split(':').map(Number));
for (const [minute, seconds] of cuts)
  void sleep(minute * 60_000).then(async () => {
    const pid = Number(readFileSync(OUT + '/pid', 'utf8'));
    if (seconds) appendFileSync(OUT + '/away', 'x');
    process.kill(pid, 'SIGUSR2');
    await sleep(seconds * 1000);
    if (seconds) rmSync(OUT + '/away', { force: true });
  });
await Promise.all(
  st.map(async (s, i) => {
    await sleep(i * 300);
    while (Date.now() < end) {
      const b = Date.now();
      s.asks++;
      try {
        const w = await follows.wants({
          followId: s.id,
          worth: '10000',
          left: undefined,
          held: [...s.held].map(([market, size]) => ({ market, size })),
        });
        s.lastOk = Date.now();
        if (w.over) s.over = w.over.why;
        for (const x of w.wants) {
          if (s.held.get(x.market) !== x.size) s.orders++;
          if (x.size === '0') s.held.delete(x.market);
          else s.held.set(x.market, x.size);
        }
      } catch {
        s.refused++;
        s.blindMost = Math.max(s.blindMost, Date.now() - s.lastOk);
      }
      s.slow.push(Date.now() - b);
      await sleep(Math.max(0, 3000 - (Date.now() - b)));
    }
  }),
);
const gaps = cuts.map(([m, seconds]) => [t0 + m * 60_000 - 1000, t0 + m * 60_000 + seconds * 1000 + 45_000]);
const rows = await sql`SELECT follow, fill, coin, why, traded_at, extract(epoch from (heard_at-traded_at))*1000 AS late FROM heard`;
const q = (l, p) => Math.round(l[Math.min(l.length - 1, Math.floor(l.length * p))] ?? -1);
const lateOf = (some) => {
  const l = some.map((r) => Number(r.late)).sort((a, b) => a - b);
  return { trades: l.length, middle: q(l, 0.5), p95: q(l, 0.95), worst: q(l, 1) };
};
const inGap = (r) => gaps.some(([a, b]) => r.traded_at.getTime() >= a && r.traded_at.getTime() <= b);
const url = 'https://api.hyperliquid' + '.xyz/info';
const ask = async (type, user, startTime) => {
  for (let t = 0; ; t++) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type, user, startTime, aggregateByTime: true }),
    });
    if (r.ok) return r.json();
    if (t > 8) throw new Error(type + ' ' + r.status);
    await sleep(8000);
  }
};
const lives = new Map((await sql`SELECT id, live FROM follows`).map((r) => [r.id, r.live]));
const judged = [];
for (const s of st) {
  const mine = rows.filter((r) => r.follow === s.id),
    live = lives.get(s.id);
  // From a minute in (all lines stand by then) to fifteen seconds before the end.
  const [from, until] = [t0 + Math.min(60_000, MIN * 20_000), end - 10_000],
    fills = await ask('userFillsByTime', s.address, from),
    slices = await ask('userTwapSliceFillsByTime', s.address, from);
  const real = new Map(
    [...slices.map((x) => x.fill ?? x), ...fills]
      .filter((f) => f.time <= until && !/^[@#+]/.test(f.coin) && !f.coin.includes('/') && Number(f.sz) > 0)
      .map((f) => [`${f.tid}:${f.side === 'B' ? 'buy' : 'sell'}`, f]),
  );
  const got = mine.filter((r) => r.traded_at.getTime() >= from && r.traded_at.getTime() <= until),
    ids = got.map((r) => r.fill);
  const missed = (live?.coins ?? []).filter(([, c]) => c.why === 'missed').length;
  judged.push({
    real: real.size,
    isCut: fills.length >= 2000,
    got: ids.length,
    neverHeard: [...real.keys()].filter((k) => !ids.includes(k)).length,
    // Market and second of the run, never whose.
    neverHeardAt: Object.entries(
      [...real]
        .filter(([k]) => !ids.includes(k))
        .reduce((all, [, f]) => {
          const at = `${f.coin} ${Math.round((f.time - t0) / 1000)}`;
          return { ...all, [at]: (all[at] ?? 0) + 1 };
        }, {}),
    ).slice(0, 40),
    twice: ids.length - new Set(ids).size,
    notReal: ids.filter((k) => !real.has(k)).length,
    missedMarkets: missed,
  });
  await sleep(1500);
}
const why = {};
for (const r of rows) why[r.why ?? 'copied'] = (why[r.why ?? 'copied'] ?? 0) + 1;
const slow = st.flatMap((s) => s.slow).sort((a, b) => a - b);
const weight = readFileSync(OUT + '/log', 'utf8')
  .split('\n')
  .filter((l) => l.includes('"practice.minute"'))
  .map((l) => JSON.parse(l).line)
  .map((l) =>
    Object.fromEntries(
      Object.entries(l)
        .filter(([, v]) => v?.weight)
        .map(([k, v]) => [k, v.weight]),
    ),
  );
const result = {
  minutes: MIN,
  traders: N,
  cuts: CUTS,
  lateMsAll: lateOf(rows),
  lateMsOutsideCuts: lateOf(rows.filter((r) => !inGap(r))),
  why,
  closed: st.filter((s) => s.over).map((s) => s.over),
  asks: slow.length,
  refused: st.map((s) => s.refused),
  blindMostSeconds: Math.round(Math.max(...st.map((s) => s.blindMost)) / 1000),
  answerMs: { middle: q(slow, 0.5), worst: q(slow, 1) },
  orders: st.map((s) => s.orders),
  judged,
  weightPerMinute: weight,
  notes: readFileSync(OUT + '/notes', 'utf8')
    .split('\n')
    .filter(Boolean)
    .reduce((all, l) => {
      const k = l.replace(/^\d+ /, '');
      all[k] = (all[k] ?? 0) + 1;
      return all;
    }, {}),
  warns,
};
writeFileSync(OUT + '/result.json', JSON.stringify(result, null, 1));
console.log(JSON.stringify(result, null, 1).replace(/\n {3,}/g, ' '));
await follows.stop();
await sql.end();
const bad = result.closed.length || judged.some((j) => j.twice || j.neverHeard || j.notReal);
process.exit(bad ? 1 : 0);
