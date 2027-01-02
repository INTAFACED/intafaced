import { describe, expect, it } from 'vitest';
import { MONEY_LAWS } from './laws.js';
import { MemoryMoney } from './memory.js';
import { usedWithCards } from './rules.js';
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
  const cards = [{ name: 'card', limit: 80n, took: [{ units: 60n, at: midnight - 60_000 }] }];
  const used = (now: number, going = 0n) => usedWithCards(cards, going, now).get('card');
  const last = midnight - 60_000 + 86_400_000 - 1;
  expect([midnight - 1, midnight, last, last + 1].map((now) => used(now))).toEqual([60n, 60n, 60n, 0n]);
  expect(used(midnight, 15n)).toBe(75n);
});
