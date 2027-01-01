import { expect, it } from 'vitest';
import { MemoryMoney } from './memory.js';
import type { Terms } from './schemas.js';
import { toAmount, toInstant, toSeconds, toUnits } from './units.js';

const hex = (n: number, bytes: number): string => `0x${n.toString(16).padStart(bytes * 2, '0')}`;
const NINA = '6f1c2b1e-5a0d-4b52-8f0b-0f3f6b1f0a11';
const MINE = hex(0xa1, 20);

/** The same numbers for the same seed, so that a story that fails can be told again. */
function dice(seed: number): (below: number) => number {
  let at = seed;
  return (below) => {
    at = (Math.imul(at, 1_103_515_245) + 12_345) >>> 0;
    return (at >>> 8) % below;
  };
}

it('whatever happens in whatever order, every yes can be paid, once, and nothing is left over or missing', async () => {
  const seen = { yes: 0, no: 0, paid: 0, together: 0 };
  for (let seed = 1; seed <= 60; seed++) {
    const world = new MemoryMoney();
    const roll = dice(seed);
    // Books of our own beside it, kept only from what we did and what the token answered.
    let given = 0n;
    const signed = new Map<string, Terms>();
    const paid = new Set<string>();
    const give = (units: bigint) => {
      world.give(MINE, toAmount(units));
      given += units;
    };
    const gone = () => [...paid].reduce((sum, key) => sum + toUnits(signed.get(key)!.amount), 0n);
    give(BigInt(1 + roll(20_000_000)));
    for (let step = 0; step < 60; step++) {
      const what = roll(10);
      const room = roll(2) ? ('people-pay' as const) : ('get-paid' as const);
      if (what < 5) {
        const key = `payment:${step}`;
        const units = BigInt(1 + roll(8_000_000));
        // A part of some comes out of savings in the same transaction.
        const beside = roll(3) ? 0n : (units * BigInt(1 + roll(100))) / 100n;
        const begins = roll(3) ? null : toInstant(toSeconds(world.now) + BigInt(30 + roll(900)));
        const one: Terms = {
          key,
          amount: toAmount(units),
          to: hex(0xb000 + step, 20),
          toUser: null,
          nonce: hex(step + 1, 32),
          validFrom: begins,
          diesAt: toInstant(toSeconds(world.now) + BigInt(1_000 + roll(4_000))),
          what: { kind: 'person', title: '', payee: 'sam' },
          refunds: null,
          ...(beside > 0n && { beside: toAmount(beside) }),
        };
        const said = await world.door(room).take({ userId: NINA, wallet: MINE, takes: [one] });
        seen[said.ok ? 'yes' : 'no']++;
        if (said.ok && begins === null) signed.set(key, one);
      } else if (what < 8) {
        const open = [...signed].filter(([key]) => !paid.has(key));
        const next = open[roll(Math.max(open.length, 1))];
        if (next) {
          const said = world.pay(MINE, next[1]);
          // A yes means the dollars are there. Only time can end it.
          expect(['paid', 'late'], `story ${seed}, step ${step}`).toContain(said);
          if (said === 'paid') {
            paid.add(next[0]);
            if (next[1].beside !== undefined) {
              given += toUnits(next[1].beside);
              seen.together++;
            }
          }
          seen.paid++;
          expect(world.pay(MINE, next[1])).not.toBe('paid');
        }
      } else if (what === 8) world.pass(roll(400));
      else give(BigInt(roll(3_000_000)));

      const purse = await world.door(room).purse({ userId: NINA, wallet: MINE });
      expect(purse.has, `story ${seed}, step ${step}`).toBe(toAmount(given - gone()));
      expect(toUnits(purse.free!) <= toUnits(purse.has!)).toBe(true);
    }
    // All that is still open and in time can go, one after the other, to the last cent.
    for (const [key, one] of signed) if (!paid.has(key)) expect(['paid', 'late']).toContain(world.pay(MINE, one));
  }
  expect(Math.min(seen.yes, seen.no, seen.paid, seen.together)).toBeGreaterThan(100);
});
