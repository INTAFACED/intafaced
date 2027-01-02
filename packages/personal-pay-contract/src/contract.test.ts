import { expect, it } from 'vitest';
import { procedureSchemaFiles } from '@intafaced/contracts/procedure';
import * as examples from './examples.js';
import { PERSONAL_PAY_PROCEDURES } from './procedure-registry.js';
import * as procedures from './procedures.js';
import * as abroad from './abroad.js';
import * as cards from './cards.js';
import * as passes from './passes.js';
import * as spends from './spends.js';
import { billSchema, linkSchema, lookupSchema, overviewSchema, paymentStateSchema, repeatSchema, toSignSchema } from './schemas.js';
import { splitBill, splitEqually } from './split.js';

it('every call is on the list, is somebody’s, and can be written down for another language', () => {
  const ofSpends = [spends, abroad, passes, cards].flatMap((all) =>
    Object.keys(all).filter((name) =>
      /^(?:SPENDS?|ABROAD|PASS(?:ES)?|HELD_CARDS?(?=_(?:LIST|MAKE|END|SHARE)$)|SHARED_CARDS|CARD_ASK)_/.test(name),
    ),
  );
  expect(PERSONAL_PAY_PROCEDURES).toHaveLength(Object.keys(procedures).length + ofSpends.length);
  // What our own services may ask lies apart from what somebody signed in can, and each names who.
  for (const p of PERSONAL_PAY_PROCEDURES)
    expect([p.name, p.access.caller]).toEqual([p.name, p.transport === 'http' && p.path.startsWith('/s2s/') ? 'service' : 'signedIn']);
  expect(Object.keys(procedureSchemaFiles(PERSONAL_PAY_PROCEDURES)).length).toBeGreaterThan(0);
});

it('every sample gets the verdict that stands beside it', () => {
  for (const p of PERSONAL_PAY_PROCEDURES)
    for (const sample of p.samples)
      expect([p.name, p.input.safeParse(sample.input).success]).toEqual([p.name, sample.verdict === 'accept']);
});

it('every example is an answer the service could give, and every state of a payment has one', () => {
  overviewSchema.parse(examples.overview);
  overviewSchema.parse(examples.emptyOverview);
  linkSchema.parse(examples.linkForMe);
  toSignSchema.parse(examples.toSign(1));
  Object.values(examples.lookups).forEach((one) => lookupSchema.parse(one));
  const shown = [...examples.sends, ...examples.asks, ...examples.repeats.flatMap((r) => r.payments.map((p) => p.payment))];
  expect(new Set(shown.map((p) => p.state))).toEqual(new Set(paymentStateSchema.options));
});

const units = (amount: string) => {
  const [whole, part = ''] = amount.split('.');
  return BigInt(whole! + part.padEnd(6, '0'));
};
it('the bill comes to its total', () => {
  const { own, shares, total } = billSchema.parse(examples.bill);
  expect(shares.reduce((sum, share) => sum + units(share.amount), units(own))).toBe(units(total));
});

it('stopped is said only when nothing of it is open, and stopping while anything is', () => {
  for (const repeat of examples.repeats.map((r) => repeatSchema.parse(r))) {
    const open = repeat.payments.some((p) => !p.payment.final);
    if (repeat.state === 'stopped' || repeat.state === 'ended') expect(open).toBe(false);
    if (repeat.state === 'stopping') expect(open).toBe(true);
  }
});

it('equal parts always add up, and no two differ by more than one unit', () => {
  for (const [total, people] of [
    [100_000_000n, 3],
    [1n, 4],
    [10_000_001n, 7],
    [5n, 1],
  ] as const) {
    const parts = splitEqually(total, people);
    expect(parts).toHaveLength(people);
    expect(parts.reduce((a, b) => a + b, 0n)).toBe(total);
    expect(parts[0]! - parts.at(-1)!).toBeLessThanOrEqual(1n);
  }
  expect(splitBill(100n, [40n, 70n], true)).toEqual({ no: 'The shares come to more than the total.' });
  expect(splitBill(100n, [null, null], true)).toEqual({ own: 33n, shares: [34n, 33n] });
  expect(splitBill(100_000_000n, [null, null], true)).toEqual({ own: 33_330_000n, shares: [33_340_000n, 33_330_000n] });
  expect(splitBill(10_000n, [null, null], true)).toEqual({ own: 3_333n, shares: [3_334n, 3_333n] });
});
