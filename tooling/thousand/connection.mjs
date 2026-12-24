import { venueRead } from '../../apps/customer/src/features/trade/venue/venue-reads.ts';
import { recordsOf } from '../../apps/customer/src/next/live/orders/record.ts';
import { walked } from '../../apps/customer/src/next/live/trades-of.ts';
import { soFar } from '../../apps/customer/src/next/live/orders/so-far.ts';
import { num, fmt, U } from './book.mjs';
import assert from 'node:assert/strict';
const clock = () => new Promise((resolve) => setImmediate(resolve));
const asOf = new Date().toISOString();
const ok = (value) => ({ ok: true, data: { value, asOf } });
const strings = (xs) => JSON.parse(JSON.stringify(xs, (_, v) => (typeof v === 'bigint' ? fmt(v) : v)));
export async function connection(seed, raw, pos, see) {
  const records = strings(raw.fills);
  const size = pos.size,
    fees = raw.fills.reduce((n, f) => n + f.venueFee + f.builderFee, 0n);
  const pending = [];
  const read = venueRead('f:sample-' + seed + ':origins', (signal) => new Promise((resolve) => pending.push({ resolve, signal })), 60000);
  const stop = read.subscribe(() => {});
  const next = async (answer) => {
    await clock();
    const request = pending.shift();
    assert.ok(request);
    request.resolve(answer);
    await clock();
    return read.getSnapshot();
  };
  const load = async (answer) => {
    read.getSnapshot().reload();
    return next(answer);
  };
  const sums = (rows) => {
    const one = recordsOf(rows, [], () => null);
    const trade = walked(rows, []).running;
    const p = soFar(strings(pos), rows, []);
    return [one.length, one[0] ? num(one[0].size) : null, trade.length, p?.fees === undefined ? null : num(p.fees)];
  };
  try {
    const partial = await next(ok(records.slice(0, 1)));
    assert.equal(partial.data.value.length, 1);
    const missing = await load({ ok: false, reason: 'unreachable' });
    see('offline marker', [missing.failure?.reason, missing.data?.value.length], ['unreachable', 1], (x) => (x[0] = null));
    read.getSnapshot().reload();
    await clock();
    const delayed = pending.shift();
    const reordered = await load(ok([...records].reverse()));
    see('missed fills recovered', sums(reordered.data.value), [1, size, 1, fees], (x) => (x[1] /= 3n));
    delayed.resolve(ok(records.slice(0, 2)));
    await clock();
    see(
      'late reply',
      [delayed.signal.aborted, ...sums(read.getSnapshot().data.value)],
      [true, 1, size, 1, fees],
      (x) => (x[2] -= size / 3n),
    );
    const again = await load(ok([...records].reverse()));
    see('repeated fill list', sums(again.data.value), [1, size, 1, fees], (x) => (x[3] += U / 100n));
  } finally {
    stop();
  }
}
