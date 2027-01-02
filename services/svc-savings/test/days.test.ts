import * as call from '@intafaced/savings-contract';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { countedTo } from '../src/book.js';
import type { PersonRow } from '../src/db.js';
import { hadAt } from '../src/midnights.js';
import { Line } from './support/line.js';
import { units, until, usd, World, type Human } from './support/world.js';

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

// Catches: interest of one month told in the next, because the network had forgotten by then what lay there at midnight (beta, 1 Jan 2027).
it('still says what lay there at a midnight that the network has forgotten, also after a start, and nothing of one it never saw', async () => {
  const [eva, gil] = [await w.saver(500), await w.person({ dollars: 60 })];
  // Gil has never saved, and has looked at their money before that midnight.
  await w.look(gil, 'the payment', (seen) => seen.free === '60');
  const day = await nextDay();
  await w.chain.finish();
  await w.look(eva, 'the new day', (seen) => (seen.asOf?.at ?? '') > day);
  const before = await ofDay(eva, day);
  expect(before.opens).toMatchObject({ wallet: '200', putIn: '300', takenOut: '0' });
  const plain = await ofDay(gil, day);
  expect(plain.opens).toMatchObject({ wallet: '60', ...zero });
  const { hash, number } = await w.chain.read.getBlock({ blockNumber: BigInt(before.opens?.block ?? 0) });
  const both = [eva, gil].map((who) => who.wallet.address.toLowerCase());
  const rows = async () => (await w.running!.app.sql`SELECT 1 FROM midnights WHERE wallet = ANY(${both}) AND hash = ${hash}`).length;
  await until('the midnight to be written down', rows, { good: (many) => many === 2 });
  for (const one of [hash, `0x${number.toString(16)}`]) line.forgotten.add(one);
  await w.pause();
  await w.start();
  expect((await ofDay(eva, day)).opens).toEqual(before.opens);
  expect(await ofDay(gil, day)).toMatchObject({ opens: plain.opens, earned: '0' });
  // Somebody of whom nothing was written down isn't told a zero.
  const fay = await w.person({ dollars: 30 });
  await w.look(fay, 'the network to be seen', (seen) => seen.free === '30');
  expect((await ofDay(fay, day)).opens).toBeNull();
  line.forgotten.clear();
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

// Catches: a day without an opening for everybody, because the network began on it and has forgotten its first block since (beta, 1 Jan 2027).
it('begins with nothing where the network did, also once that has forgotten its first block, and never says so of a later one', async () => {
  const began = await w.chain.read.getBlock({ blockNumber: 0n });
  const next = await w.chain.read.getBlock({ blockNumber: 1n });
  for (const { hash, number } of [began, next]) for (const one of [hash, `0x${number.toString(16)}`]) line.forgotten.add(one);
  const ida = await w.person({ dollars: 90 });
  const paid = await w.chain.read.getBlock();
  await w.look(ida, 'the payment to be counted', (seen) => BigInt(seen.asOf?.block ?? 0) >= paid.number);
  expect((await ofDay(ida, dayAt(began.timestamp))).opens).toMatchObject({ block: '0', wallet: '0', ...zero });
  const { app } = w.running!;
  const [person] = await app.sql<PersonRow[]>`SELECT * FROM people WHERE wallet = ${ida.wallet.address.toLowerCase()}`;
  await expect(hadAt(app, person!, { number: next.number, hash: next.hash, time: next.timestamp })).rejects.toThrow();
  line.forgotten.clear();
});

// Catches: a day without an end, because the pool was made between two questions about the block before it (CI, 1 Jan 2027).
it('has its end also while the network makes the pool of whoever asks', async () => {
  await w.roundsByHand(async (round) => {
    const jo = await w.person({ dollars: 70 });
    await round();
    // Now we know of them, and nobody has made their pool yet.
    await w.ok(jo, call.SAVINGS_READ);
    const { pool } = await w.own(jo);
    const head = await countedTo(w.running!.app.sql);
    if (head === null) throw new Error('nothing was counted');
    const { number, time } = head.newest;
    const isMade = line.stopAt('eth_getCode', `${pool}","0x${number.toString(16)}"`);
    const its = ofDay(jo, dayAt(time));
    await isMade.here;
    await round();
    await until('the pool to be made', () => w.chain.read.getCode({ address: pool }), { good: (code) => code !== undefined });
    isMade.goOn('asOfNow');
    expect((await its).closes).toMatchObject({ wallet: '70', ...zero });
  });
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
