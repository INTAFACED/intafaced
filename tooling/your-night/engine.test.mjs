import { test } from 'node:test'; import assert from 'node:assert/strict'; import * as e from './engine.mjs'; import { stepFor } from './door.mjs';
const $ = (v) => Number(e.cents(v)) / 100; let id = 0; const T0 = Date.UTC(2026, 0, 5, 12), M = 60_000;
/** Made-up fills only. */
const book = () => { const held = {}, out = []; return { out, do(at, coin, side, sz, px, o = {}) { const was = held[coin] ?? 0, d = side === 'B' ? sz : -sz; held[coin] = +(was + d).toFixed(6); out.push({ coin, px: String(px), sz: String(sz), side, time: T0 + at * M, startPosition: String(was), dir: '', closedPnl: '0', oid: ++id, crossed: true, fee: '0', tid: ++id, feeToken: 'USDC', ...o }); return this; } }; };
const eight = (b, loss = 10) => { for (let i = 0; i < 8; i++) b.do(i * 10, 'AAA', 'B', 1, 100).do(i * 10 + 5, 'AAA', 'A', 1, i === 3 ? 100 - loss : 101, { closedPnl: i === 3 ? String(-loss) : '1' }); return b; };
const bar = (at, c, ms = 60) => [T0 + at * M, 0n, 0n, 0n, e.dec(c), ms * M];
test('a long with fees, bought twice: sold - bought - fees', () => { const b = book().do(0, 'SOL', 'B', 10, 100, { fee: '0.45' }).do(5, 'SOL', 'B', 10, 90, { fee: '0.405' }).do(9, 'SOL', 'A', 20, 80, { fee: '0.72', closedPnl: '-300' }); const [t] = e.tradesOf(e.fillsOf(b.out)).done; assert.equal(t.whole, true); assert.equal($(e.resultOf(t)), -301.58); });
test('a fill through zero ends one trade and starts the next, its fee split by size', () => { const b = book().do(0, 'SOL', 'B', 1, 100).do(5, 'SOL', 'A', 4, 90, { fee: '4', closedPnl: '-10' }).do(9, 'SOL', 'B', 3, 80, { closedPnl: '30' }); const { done } = e.tradesOf(e.fillsOf(b.out)); assert.deepEqual(done.map((t) => $(e.resultOf(t))), [-11, 27]); });
test('fills of one millisecond are put in order by what was held before each', () => { const b = book().do(0, 'SOL', 'B', 1, 100).do(1, 'SOL', 'B', 2, 100).do(1, 'SOL', 'B', 3, 100).do(1, 'SOL', 'B', 4, 100).do(2, 'SOL', 'A', 10, 101, { closedPnl: '10' }); const m = [b.out[0], b.out[3], b.out[1], b.out[2], b.out[4]]; const { done } = e.tradesOf(e.fillsOf(m)); assert.equal(done.length, 1); assert.equal(done[0].whole, true); });
test('a hole, a start we did not see, and a sum the exchange does not share: not whole', () => {
  const b = book().do(0, 'SOL', 'B', 5, 100).do(1, 'SOL', 'A', 5, 90, { closedPnl: '-50' }).do(2, 'SOL', 'B', 5, 90).do(3, 'SOL', 'A', 5, 80, { closedPnl: '-50' });
  assert.deepEqual(e.tradesOf(e.fillsOf(b.out)).done.map((t) => t.whole), [true, true]);
  assert.deepEqual(e.tradesOf(e.fillsOf(b.out.filter((_, i) => i !== 1))).done.map((t) => t.whole), [false, true]);
  assert.deepEqual(e.tradesOf(e.fillsOf(b.out.slice(1))).done.map((t) => t.whole), [false, true]);
  assert.deepEqual(e.tradesOf(e.fillsOf(b.out.map((f, i) => (i === 1 ? { ...f, closedPnl: '-40' } : f)))).done.map((t) => t.whole), [false, true]);
});
test('a day of funding in one row goes to the hours it was held, and comes out whole', () => {
  const day = Date.UTC(2026, 0, 5); const b = book().do(30, 'SOL', 'B', 1, 100).do(150, 'SOL', 'B', 1, 100).do(270, 'SOL', 'A', 2, 100); const { done } = e.tradesOf(e.fillsOf(b.out)); // held at 13,14 (1), 15,16 (2)
  e.addFunding(done, [{ time: day, delta: { coin: 'SOL', usdc: '-1.000001', nSamples: 4 } }]); assert.deepEqual(done[0].fund.map((f) => new Date(f.t).getUTCHours()), [13, 14, 15, 16]); assert.equal(done[0].fund.reduce((a, f) => a + f.usd, 0n), e.dec('-1.000001')); assert.equal($(done[0].fund[2].usd), -0.33);
  const rates = new Map([13, 14, 15, 16].map((h) => [`SOL:${day + h * e.HOUR}`, e.dec(h === 16 ? '0.0003' : '0.0001')])); e.addFunding(done, [{ time: day, delta: { coin: 'SOL', usdc: '-1', nSamples: 4 } }], rates); assert.deepEqual(done[0].fund.map((f) => $(f.usd)), [-0.1, -0.1, -0.2, -0.6]);
});
test('the line speaks at the first close past the old record, and out now is exact', () => {
  const b = eight(book(), 10).do(100, 'SOL', 'B', 10, 100, { fee: '0.45' }).do(500, 'SOL', 'A', 10, 80, { fee: '0.36', closedPnl: '-200' }); const F = e.fillsOf(b.out), { done } = e.tradesOf(F), t = done.at(-1), rec = e.recordOf(done);
  const p = e.walk(t, [bar(120, 99.2), bar(180, 98.95), bar(240, 97), bar(300, 85)], e.dec('0.00045')), l = e.speaks(p, rec, t.to);
  assert.equal(l.t, T0 + 240 * M); assert.equal($(l.out), -11.4); assert.equal($(l.was), -10); assert.equal($(e.resultOf(t)), -200.81); assert.equal(p.at(-1).out, e.resultOf(t));
});
test('exactly the old record is not more than it; under eight trades it is silent', () => {
  const mk = (n) => { const b = book(); for (let i = 0; i < n; i++) b.do(i * 10, 'AAA', 'B', 1, 100).do(i * 10 + 5, 'AAA', 'A', 1, 90, { closedPnl: '-10' }); return b.do(100, 'SOL', 'B', 1, 100).do(500, 'SOL', 'A', 1, 50, { closedPnl: '-50' }); };
  const at = (n, px) => { const { done } = e.tradesOf(e.fillsOf(mk(n).out)), t = done.at(-1); return e.speaks(e.walk(t, [bar(120, px)], 0n), e.recordOf(done), t.to); };
  assert.equal(at(8, 90), null); assert.equal(at(7, 60), null); assert.ok(at(8, 89.99));
});
test('it uses nothing later: 400 made-up trades, cut off right after the line, say the same', () => {
  let s = 7; const r = () => ((s = (s * 48271) % 2147483647) / 2147483647); let spoke = 0;
  for (let k = 0; k < 400; k++) {
    const b = eight(book(), 5); let px = 100, held = 0; const bars = []; for (let i = 0; i < 40; i++) { const at = 100 + i * 10; px = Math.max(5, +(px * (0.97 + r() * 0.055)).toFixed(2)); if (r() < 0.25 && held < 30) { const z = 1 + Math.floor(r() * 5); b.do(at + 3, 'SOL', 'B', z, px, { fee: String(z / 100) }); held += z; } else if (held > 1 && r() < 0.1) { b.do(at + 3, 'SOL', 'A', 1, px); held--; } bars.push(bar(at, px, 10)); }
    if (!held) continue; b.do(600, 'SOL', 'A', held, px); const run = (fills, bb, end) => { const { done, open } = e.tradesOf(e.fillsOf(fills)); for (const t of [...done, ...open]) t.whole = true; const t = done.find((x) => x.coin === 'SOL') ?? { ...open.find((x) => x.coin === 'SOL'), to: end }; return t ? e.speaks(e.walk(t, bb, e.dec('0.0005')), e.recordOf(done.filter((x) => x.coin !== 'SOL')), Infinity) : null; };
    const l = run(b.out, bars, 0); if (!l) continue; spoke++; const c = run(b.out.filter((f) => f.time <= l.t), bars.filter((x) => x[0] + x[5] <= l.t), l.t); assert.equal(c.t, l.t); assert.equal(c.out, l.out);
  } assert.ok(spoke > 100, String(spoke));
});
test('candles: the finest the exchange still has', () => { const n = Date.UTC(2026, 11, 26); assert.equal(stepFor(n - 3 * e.DAY, n - 2.9 * e.DAY, n), '1m'); assert.equal(stepFor(n - 10 * e.DAY, n - 9 * e.DAY, n), '5m'); assert.equal(stepFor(n - 200 * e.DAY, n - 199 * e.DAY, n), '1h'); assert.equal(stepFor(n - 300 * e.DAY, n - 299 * e.DAY, n), '2h'); });
