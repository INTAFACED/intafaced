import { describe, expect, it } from 'vitest';
import { MONEY_LAWS } from './laws.js';
import { MemoryMoney } from './memory.js';
import { cardsPart, leftIn, takeChange, usedAround, usedBy } from './rules.js';
import { takeSchema } from './schemas.js';
import { toAmount, toUnits } from './units.js';

const A_TAKE = {
  key: 'payment:1',
  amount: '5',
  to: `0x${'2b'.repeat(20)}`,
  toUser: null,
  nonce: `0x${'3c'.repeat(32)}`,
  validFrom: null,
  diesAt: '2027-01-01T00:00:00Z',
  what: { kind: 'person' as const, title: '', payee: 'sam' },
  refunds: null,
};
const CALL = { userId: '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11', wallet: `0x${'1a'.repeat(20)}`, takes: [A_TAKE] };

it('what can’t be a promise is refused at the door', () => {
  const says = (more: object) => takeSchema.safeParse({ ...CALL, takes: [{ ...A_TAKE, ...more }] }).success;
  expect([says({}), says({ amount: '4.50' }), says({ validFrom: '2026-12-31T00:00:00Z' })]).toEqual([true, true, true]);
  for (const bad of [
    { amount: 5 },
    { amount: '0.00' },
    { amount: '1.0000001' },
    { validFrom: A_TAKE.diesAt },
    { diesAt: '2027-01-01T00:00:00.5Z' },
    { to: A_TAKE.to.toUpperCase() },
    { key: 'Pizza for sam' },
    { what: { ...A_TAKE.what, title: 'Pizza\nfor' } },
    { more: true },
  ])
    expect([bad, says(bad)]).toEqual([bad, false]);
  for (const takes of [[], [A_TAKE, A_TAKE], [A_TAKE, { ...A_TAKE, key: 'payment:2' }]])
    expect(takeSchema.safeParse({ ...CALL, takes }).success).toBe(false);
});

it('an amount and its units say the same, to the last one', () => {
  for (const units of [0n, 1n, 999_999n, 1_000_000n, 1_000_001n, 123_456_789_012_345_678n]) expect(toUnits(toAmount(units))).toBe(units);
  expect([toAmount(4_500_000n), toAmount(1n), toUnits('4.50')]).toEqual(['4.5', '0.000001', 4_500_000n]);
  for (const bad of ['1.0000001', '-1', '1e3', '', '1,5']) expect(() => toUnits(bad)).toThrow();
});

describe('the keeper in memory', () => {
  it.each(MONEY_LAWS)('%s', async (_name, law) => law(new MemoryMoney()));

  it('an answer that gets lost was still heard: the same call finds it', async () => {
    const world = new MemoryMoney();
    world.give(CALL.wallet, '5');
    world.losesAnswers = 1;
    await expect(world.door('people-pay').take(CALL)).rejects.toThrow('money.unseen');
    expect(await world.door('people-pay').take(CALL)).toMatchObject({ ok: true, promises: [{ state: 'taken' }] });
  });
});

// Catches: a shared card whose limit counts as unused right after midnight, while its contract still holds what it took a few minutes earlier.
it('what a shared card took counts for 24 hours to the second, also across midnight', () => {
  const midnight = Date.UTC(2027, 0, 3);
  const cards = [{ wallet: 'mine', limit: 80n, took: [{ units: 60n, at: midnight - 60_000, last: midnight - 60_000 }] }];
  const free = (now: number, at = now, going = 0n) =>
    usedBy(cardsPart(cards, [{ wallet: 'mine', units: going, at: now, last: now }], now), at);
  const last = midnight - 60_000 + 86_400_000 - 1;
  expect([midnight - 1, midnight, last, last + 1].map((now) => free(now))).toEqual([20n, 20n, 20n, 80n]);
  // Seen from before it is the same, to the same second.
  expect([last, last + 1, last + 86_400_000].map((at) => free(midnight, at))).toEqual([20n, 80n, 80n]);
  expect([midnight, last, last + 1, midnight + 86_400_000].map((at) => free(midnight, at, 15n))).toEqual([5n, 5n, 65n, 80n]);
});

// Holds: at every moment, cards and what goes with them come to the limits of the cards, or to what really goes where that is more. Counted by hand beside it.
it.each(Array.from({ length: 200 }, (_, i) => i + 1))('random cards %i: what is kept free is exact at every moment', (seed) => {
  let state = seed;
  const roll = (many: number): number => (state = (state * 48_271) % 2_147_483_647) % many;
  const some = <T>(most: number, one: () => T): T[] => Array.from({ length: roll(most + 1) }, one);
  const [day, now] = [24, 1_000];
  const hour = (at: number) => at * 3_600_000;
  const wallet = () => ['mine', 'also mine'][roll(2)] ?? '';
  const cards = some(3, () => ({
    wallet: wallet(),
    limit: BigInt(roll(5) * 10),
    took: some(3, () => ({ units: BigInt(roll(30)), at: now - roll(30) })),
  }));
  const going = some(4, () => {
    const at = now + (roll(2) === 0 ? 0 : roll(90));
    return { wallet: wallet(), units: BigInt(roll(40)), at, last: at + roll(40) };
  });
  const said = cardsPart(
    cards.map((card) => ({ ...card, took: card.took.map(({ units, at }) => ({ units, at: hour(at), last: hour(at) })) })),
    going.map((one) => ({ ...one, at: hour(one.at), last: hour(one.last) })),
    hour(now),
  );
  for (let at = now; at < now + 200; at++) {
    let most = 0n;
    for (const whose of ['mine', 'also mine']) {
      let room = 0n;
      for (const { wallet, limit, took } of cards) {
        if (wallet !== whose) continue;
        let left = limit;
        for (const one of took) if (at - one.at < day) left -= one.units;
        if (left > 0n) room += left;
      }
      for (const one of going) if (one.wallet === whose && one.at <= at && at - one.last < day) room -= one.units;
      if (room > 0n) most += room;
    }
    expect([at - now, usedBy(said, hour(at))]).toEqual([at - now, most]);
  }
});

// Holds: over the limit a word may only stand in for as much as can go anyway, and only for as long as that would count.
it('a word that changes more than itself holds where it adds nothing, at every moment', () => {
  const [now, day] = [1_000 * 86_400_000, 86_400_000];
  const once = (units: bigint, at = now) => ({ units, at, last: at });
  const stays = (units: bigint) => ({ ...once(units), hangs: true });
  const all = (...counted: ReturnType<typeof once>[]) => ({ counted, able: counted });
  const ok = (before: Parameters<typeof takeChange>[0]['before'], after: Parameters<typeof takeChange>[0]['after']) =>
    takeChange({ limit: 100n, before, after, now, stays: true }).ok;
  expect(ok(all(), all(stays(100n)))).toBe(true);
  expect(ok(all(), all(stays(101n)))).toBe(false);
  // They lowered their limit since. The same card again adds nothing, and one that begins as the other is over does.
  expect(ok(all(stays(150n)), all(stays(150n)))).toBe(true);
  expect(ok(all(once(150n)), all(stays(150n)))).toBe(false);
  // Only a later day has no room.
  expect(ok(all(once(60n, now + 5 * day)), all(once(60n, now + 5 * day), stays(50n)))).toBe(false);
  // What was promised and can't go any more doesn't make room for what can.
  expect(ok({ counted: [once(150n)], able: [once(90n)] }, all(once(150n)))).toBe(false);
  // A no names the moment from which it fits for good, not one before a later day that has no room.
  const agreed = [once(50n), once(90n, now + 5 * day)];
  const no = takeChange({ limit: 100n, before: all(...agreed), after: all(...agreed, stays(60n)), now, stays: true });
  expect(no).toMatchObject({ ok: false, again: new Date(now + 6 * day).toISOString() });
});

// Holds: what is asked about a day is worked out once, exactly as a count by hand gives it, and at once also for a day with very many payments.
it('a day with very many small payments is counted exactly, and at once', () => {
  const [now, day, hour] = [1_000 * 86_400_000, 86_400_000, 3_600_000];
  let state = 11;
  const roll = (many: number): number => (state = (state * 48_271) % 2_147_483_647) % many;
  for (let set = 0; set < 200; set++) {
    const all = Array.from({ length: roll(9) }, () => {
      const at = now + (roll(60) - 20) * hour;
      return { at, last: at + roll(30) * hour, units: BigInt(roll(50)), ...(roll(6) === 0 && { hangs: true }) };
    });
    const byHand = (at: number): bigint =>
      all.reduce((sum, one) => (one.at <= at && (one.hangs === true || at < one.last + day) ? sum + one.units : sum), 0n);
    for (const last of [now, now + roll(40) * hour]) {
      let most = byHand(now);
      for (let at = now + hour; at < last + day; at += hour) if (byHand(at) > most) most = byHand(at);
      expect([set, usedBy(all, now), usedAround(all, now, last)]).toEqual([set, byHand(now), most]);
    }
  }
  const took = Array.from({ length: 2_000 }, (_, i) => ({ at: now - i * 40_000, last: now - i * 40_000, units: 10_000n }));
  const began = performance.now();
  const counted = [...took, ...cardsPart([{ wallet: 'mine', limit: 100_000_000n, took }], [], now)];
  expect(leftIn(200_000_000n, counted, now)).toMatchObject({ limited: true, left: '100', frees: [] });
  const more = [...counted, { at: now, last: now, hangs: true, units: 150_000_000n }];
  const change = { before: { counted, able: counted }, after: { counted: more, able: more }, now, stays: true };
  expect(takeChange({ limit: 200_000_000n, ...change })).toEqual({ ok: false, limited: true, left: '100', again: null });
  expect(performance.now() - began).toBeLessThan(5_000);
});
