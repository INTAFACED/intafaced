import { procedureSchemaFiles } from '@intafaced/contracts/procedure';
import { expect, it } from 'vitest';
import * as examples from './examples.js';
import { payWithSavings } from './payment.js';
import { SAVINGS_PROCEDURES } from './procedure-registry.js';
import * as procedures from './procedures.js';
import {
  daySchema,
  fillSchema,
  moveSchema,
  overviewSchema,
  partSchema,
  savingsStateSchema,
  toSignSchema,
  type Overview,
} from './schemas.js';

it('every call is on the list, is somebody’s, and can be written down for another language', () => {
  expect(SAVINGS_PROCEDURES).toHaveLength(Object.keys(procedures).length);
  expect(new Set(SAVINGS_PROCEDURES.map((p) => p.access.caller))).toEqual(new Set(['signedIn']));
  expect(Object.keys(procedureSchemaFiles(SAVINGS_PROCEDURES)).length).toBeGreaterThan(0);
});

it('every sample gets the verdict that stands beside it', () => {
  for (const p of SAVINGS_PROCEDURES)
    for (const sample of p.samples)
      expect([p.name, p.input.safeParse(sample.input).success]).toEqual([p.name, sample.verdict === 'accept']);
});

const overviews: readonly Overview[] = Object.values(examples.overviews);
it('every example is an answer the service could give, and every state has one', () => {
  overviews.forEach((one) => overviewSchema.parse(one));
  examples.fills.forEach((one) => fillSchema.parse(one));
  Object.values(examples.days).forEach((one) => daySchema.parse(one));
  partSchema.options.forEach((part) => toSignSchema.parse(examples.toSign(part)));
  expect(new Set(overviews.map((one) => one.state))).toEqual(new Set(savingsStateSchema.options));
  expect(new Set(examples.fills.map((one) => one.state))).toEqual(new Set(fillSchema.shape.state.options));
  const moves = [...overviews.flatMap((one) => one.moves), ...examples.fills.flatMap((one) => one.move ?? [])];
  expect(new Set(moves.map((one) => one.state))).toEqual(new Set(moveSchema.shape.state.options));
});

const units = (amount: string) => {
  const [whole = '0', part = ''] = amount.replace('-', '').split('.');
  return BigInt(whole + part.padEnd(6, '0')) * (amount.startsWith('-') ? -1n : 1n);
};
it('the examples add up, and none says that more can leave than there is without a reason', () => {
  for (const { savings } of overviews) {
    if (savings === null) continue;
    expect(units(savings.worth) + units(savings.takenOut) - units(savings.putIn)).toBe(units(savings.earned ?? '0'));
    expect(units(savings.canLeaveNow) < units(savings.worth)).toBe(savings.why !== null);
  }
});

// Catches: a review that says another end than the one that comes, a dollar lost or made up in between, and more taken out than the pool pays.
it('a payment takes out what the wallet lacks and what stays ready there, and nothing gets lost', () => {
  const say = (need: bigint, wallet: bigint, keep: bigint, can: bigint, worth = can) => payWithSavings({ need, wallet, keep, can, worth });
  expect(say(50_000n, 10_000n, 10_000n, 90_145n)).toEqual({ out: 50_000n, wallet: 10_000n, earning: 40_145n });
  // The pool has less than all of that: the payment comes first, and what is ready is what is left of it.
  expect(say(50_000n, 10_000n, 10_000n, 45_000n, 90_145n)).toEqual({ out: 45_000n, wallet: 5_000n, earning: 45_145n });
  expect(say(50_000n, 10_000n, 10_000n, 39_999n, 90_145n)).toBeNull();
  expect(say(50_000n, 50_000n, 10_000n, 90_145n)).toEqual({ out: 0n, wallet: 0n, earning: 90_145n });
  // Some of it comes out already, for another payment: it pays first, and only the rest comes out beside it, as the service does it.
  const beside = (need: bigint) => payWithSavings({ need, wallet: 100n, keep: 200n, can: 300n, worth: 500n, coming: 200n });
  expect(beside(250n)).toEqual({ out: 200n, wallet: 50n, earning: 300n });
  expect(beside(350n)).toEqual({ out: 450n, wallet: 200n, earning: 50n });
  expect(beside(601n)).toBeNull();
  for (const need of [1n, 7n, 100n])
    for (const wallet of [0n, 6n, 100n, 101n])
      for (const keep of [0n, 3n, 500n])
        for (const can of [0n, 1n, 94n, 95n, 97n, 700n])
          for (const worth of [can, can + 11n]) {
            const after = say(need, wallet, keep, can, worth);
            if (after === null) expect(wallet + can).toBeLessThan(need);
            else {
              expect(after.wallet + after.earning).toBe(wallet + worth - need);
              expect(after.out <= can && after.wallet >= 0n && after.earning >= 0n).toBe(true);
              if (after.out > 0n) expect(after.wallet).toBe(after.out === can ? wallet + can - need : keep);
            }
          }
});
