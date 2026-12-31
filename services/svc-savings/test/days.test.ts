import * as call from '@intafaced/savings-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { Line } from './support/line.js';
import { units, usd, World, type Human } from './support/world.js';

/** A statement of a day: what was there as it began, as it ended, and what savings earned in between. */
let w: World, line: Line;
beforeAll(async () => {
  w = await World.create();
  line = await Line.to(w.chain.url);
  w.env.SAVINGS_RPC_URL = line.url;
  await w.start();
});
afterAll(async () => {
  await w?.stop();
  line?.end();
});
const ofDay = (who: Human, day: string) => w.ok(who, call.SAVINGS_DAY, { at: { day } });
const dayAt = (seconds: bigint) => new Date(Number(seconds) * 1_000).toISOString().slice(0, 10);
const newest = async () => (await w.chain.read.getBlock()).timestamp;
/** The network's clock goes on to the next midnight and a little more. */
const nextDay = async (): Promise<string> => {
  const now = await newest();
  return dayAt(await w.chain.wait(86_400n - (now % 86_400n) + 90n));
};
const zero = { worth: '0', putIn: '0', takenOut: '0', earned: '0' };

// Catches: interest of another day in today's, a cent that is lost between two days, and an opening that is worked out from the end instead of read.
it('begins where the day before ended, and the cents add up by the network itself', async () => {
  const first = dayAt(await newest());
  const ada = await w.saver(1_000);
  const day = await nextDay();
  await w.practice(ada, 'month');
  await w.look(ada, 'a month of interest', (seen) => units(seen.savings?.earned ?? '0') > usd(2));

  const it = await ofDay(ada, day);
  const { opens, closes } = it;
  if (opens === null || closes === null) throw new Error('the day could not be read');
  for (const one of [opens, closes]) expect(one).toMatchObject({ wallet: '200', putIn: '800', takenOut: '0' });
  const earned = units(it.earned ?? '0');
  expect(earned).toBeGreaterThan(usd(2));
  expect(units(opens.worth)).toBeLessThan(usd(800.5));
  expect(units(closes.wallet) + units(closes.worth)).toBe(units(opens.wallet) + units(opens.worth) + earned);
  // The day before ended at the very same block.
  const before = await ofDay(ada, first);
  expect(before.closes).toEqual(opens);
  expect(before.opens).toMatchObject({ wallet: '0', ...zero });
  // $1,000 came in that day, and $800 of it moved into savings, which is neither money in nor money out.
  expect(units(opens.wallet) + units(opens.worth)).toBe(usd(1_000) + units(before.earned ?? '0'));

  // Midnight stands between the two blocks, and the wallet is what the network says of that one.
  const { read } = w.chain;
  const [last, next] = await Promise.all([0n, 1n].map((more) => read.getBlock({ blockNumber: BigInt(opens.block) + more })));
  const midnight = BigInt(Date.parse(day) / 1_000);
  expect(last !== undefined && next !== undefined && last.timestamp < midnight && next.timestamp >= midnight).toBe(true);

  // The month before is in the opening of the next day, and what it earns from there on is its own.
  const later = await nextDay();
  await w.look(ada, 'the next day', (seen) => (seen.asOf?.at ?? '') > later);
  const then = await ofDay(ada, later);
  expect((await ofDay(ada, day)).closes).toEqual(then.opens);
  expect(units(then.opens?.earned ?? '0')).toBeGreaterThan(usd(2));
  expect(units(then.earned ?? '0')).toBe(units(then.closes?.earned ?? '0') - units(then.opens?.earned ?? '0'));
  expect(units(then.earned ?? '0')).toBeLessThan(usd(1));
});

// Catches: somebody without savings who gets no opening, and a new tester whose first day says nobody knows.
it('reads the wallet of somebody without savings, and begins with nothing where the network itself did', async () => {
  const ben = await w.person({ dollars: 70 });
  const paid = await w.chain.read.getBlock();
  // By its number: two blocks can carry the same second.
  await w.look(ben, 'the payment to be counted', (seen) => BigInt(seen.asOf?.block ?? 0) >= paid.number);
  const day = dayAt(paid.timestamp);
  expect(await ofDay(ben, day)).toMatchObject({ opens: { wallet: '0', ...zero }, closes: { wallet: '70', ...zero }, earned: '0' });
  const began = dayAt((await w.chain.read.getBlock({ blockNumber: 0n })).timestamp);
  const first = await ofDay(ben, began);
  expect(first.opens).toMatchObject({ block: '0', wallet: '0', ...zero });
  expect((first.opens?.at ?? '') >= began).toBe(true);
});

// Catches: zero where nobody can say, a day that hasn't begun told as if it had, and one person's days shown to another.
it('says nothing where nobody can know', async () => {
  const cem = await w.person({ dollars: 40 });
  await w.look(cem, 'the network to be seen', (seen) => seen.free === '40');
  const day = dayAt(await newest());
  expect(await ofDay(cem, dayAt((await newest()) + 3n * 86_400n))).toMatchObject({ opens: null, closes: null, earned: null });
  for (const wrong of ['2026-13-01', 'today', '2026-1-1'])
    expect(await w.no(cem, call.SAVINGS_DAY, { at: { day: wrong } })).toBe('400 savings.input_invalid');
  expect(await w.no(null, call.SAVINGS_DAY, { at: { day } })).toBe('401 savings.sign_in');
  const none = await w.person({ wallet: false });
  expect(await ofDay(none, day)).toEqual({ day, opens: null, closes: null, earned: null });
});
