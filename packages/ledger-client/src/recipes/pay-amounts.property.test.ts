import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  houseFees,
  merchantClearing,
  merchantProceeds,
  merchantProceedsPayoutHold as payoutHoldPot,
  railBoundary,
  userAvailable,
  venueBoundary,
} from '../accounts.js';
import { accountKey, assertValidPost, postFingerprint, signedDelta } from '../client.js';
import { MemoryLedger } from '../memory-ledger.js';
import { MAX_AMOUNT, mulBps, type Amount } from '../money.js';
import { InsufficientFundsError, InvalidEntryError, type AccountRef, type EntryInput, type PostRequest } from '../types.js';
import { MERCHANT_FEE_UNSET_CODE, MerchantFeeUnsetError } from './merchant-fee.js';
import { recipes } from './index.js';

const MERCHANT = '22222222-2222-4222-8222-222222222222';
const MERCHANT_USER = '11111111-1111-4111-8111-111111111111';
const PAYER = '33333333-3333-4333-8333-333333333333';
const ASSET = 'USD';
const TO_ASSET = 'USDT';
const RAIL = 'test';
const VENUE = 'test-venue';

const FOUR_FIT_IN_ONE_AMOUNT = MAX_AMOUNT / 4n;
const positive = (): fc.Arbitrary<Amount> => fc.bigInt({ min: 1n, max: FOUR_FIT_IN_ONE_AMOUNT });
const nonNegative = (): fc.Arbitrary<Amount> => fc.bigInt({ min: 0n, max: FOUR_FIT_IN_ONE_AMOUNT });
const notPositive = (): fc.Arbitrary<Amount> => fc.bigInt({ min: -FOUR_FIT_IN_ONE_AMOUNT, max: 0n });
const negative = (): fc.Arbitrary<Amount> => fc.bigInt({ min: -FOUR_FIT_IN_ONE_AMOUNT, max: -1n });

type Input = Record<string, unknown>;

interface PayRecipe {
  readonly name: keyof typeof recipes;
  readonly valid: fc.Arbitrary<Input>;
  readonly positive: readonly string[];
  readonly nonNegative: readonly string[];
  readonly volume: (input: Input) => Record<string, Amount>;
}

const build = (name: keyof typeof recipes, input: Input): PostRequest => (recipes[name] as (i: Input) => PostRequest)(input);
const amountOf = (input: Input, field: string): Amount => input[field] as Amount;

const captureIds = { paymentId: 'pay-1', merchantId: MERCHANT, assetId: ASSET, rail: RAIL, railRef: 'rail-ref-1' };
const refundIds = fc.record({
  refundId: fc.constant('refund-1'),
  paymentId: fc.constant('pay-1'),
  merchantId: fc.constant(MERCHANT),
  merchantUserId: fc.constant(MERCHANT_USER),
  assetId: fc.constant(ASSET),
  rail: fc.constant(RAIL),
  source: fc.constantFrom('clearing' as const, 'settled' as const),
  settledPot: fc.constantFrom('proceeds' as const, 'user' as const, undefined),
});
const payoutIds = { merchantId: MERCHANT, assetId: ASSET, rail: RAIL, withdrawalId: 'settle-1:1' };
const chargebackIds = {
  disputeId: 'dispute-1',
  paymentId: 'pay-1',
  merchantId: MERCHANT,
  merchantUserId: MERCHANT_USER,
  assetId: ASSET,
  rail: RAIL,
};
const shortfallIds = { disputeId: 'dispute-1', paymentId: 'pay-1', merchantId: MERCHANT, assetId: ASSET, rail: RAIL };
const conversionIds = {
  conversionId: 'cv-1',
  merchantId: MERCHANT,
  merchantUserId: MERCHANT_USER,
  venueId: VENUE,
  fromAsset: ASSET,
  toAsset: TO_ASSET,
};
const conversionHoldIds = { conversionId: 'cv-1', merchantId: MERCHANT, fromAsset: ASSET };
const receivedIds = { holdId: 'recv-1', userId: MERCHANT_USER, assetId: ASSET };

const withAmount = (ids: Input | fc.Arbitrary<Input>, field = 'amount'): fc.Arbitrary<Input> =>
  fc.tuple(ids instanceof fc.Arbitrary ? ids : fc.constant(ids), positive()).map(([i, a]) => ({ ...i, [field]: a }));

const one =
  (field = 'amount') =>
  (input: Input) => ({ [ASSET]: amountOf(input, field) });

const chargebackLegs = fc
  .tuple(nonNegative(), nonNegative())
  .filter(([c, m]) => c + m > 0n)
  .map(([fromClearing, fromMerchantBalance]) => ({
    ...chargebackIds,
    fromClearing,
    fromMerchantBalance,
    settledPot: undefined as 'proceeds' | 'user' | undefined,
  }))
  .chain((i) => fc.constantFrom('proceeds' as const, 'user' as const, undefined).map((settledPot) => ({ ...i, settledPot })));

const conversion = fc
  .tuple(positive(), positive(), nonNegative(), nonNegative())
  .map(([fromAmount, toAmount, feeAmount, spreadAmount]) => ({ ...conversionIds, fromAmount, toAmount, feeAmount, spreadAmount }));
const conversionVolume = (input: Input) => ({
  [ASSET]: amountOf(input, 'fromAmount'),
  [TO_ASSET]: amountOf(input, 'toAmount') + amountOf(input, 'feeAmount') + amountOf(input, 'spreadAmount'),
});

const feeRate = fc
  .integer({ min: 1, max: 10_000 })
  .chain((bps) =>
    fc
      .bigInt({ min: (10_000n + BigInt(bps) - 1n) / BigInt(bps), max: FOUR_FIT_IN_ONE_AMOUNT })
      .map((grossAmount) => ({ bps, grossAmount })),
  );

const wholeHold = (extra: Input = {}) => positive().map((amount) => ({ ...receivedIds, ...extra, amount, heldAmount: amount }) as Input);

const PAY_RECIPES: readonly PayRecipe[] = [
  { name: 'paymentCapture', valid: withAmount(captureIds), positive: ['amount'], nonNegative: [], volume: one() },
  {
    name: 'merchantSettlement',
    valid: positive().chain((gross) =>
      fc
        .bigInt({ min: 0n, max: gross - 1n })
        .map((fee) => ({ merchantId: MERCHANT, merchantUserId: MERCHANT_USER, window: 'w-1', assetId: ASSET, gross, fee })),
    ),
    positive: ['gross'],
    nonNegative: ['fee'],
    volume: one('gross'),
  },
  { name: 'paymentRefund', valid: withAmount(refundIds), positive: ['amount'], nonNegative: [], volume: one() },
  { name: 'paymentRefundReverse', valid: withAmount(refundIds), positive: ['amount'], nonNegative: [], volume: one() },
  { name: 'merchantProceedsPayoutHold', valid: withAmount(payoutIds), positive: ['amount'], nonNegative: [], volume: one() },
  { name: 'merchantProceedsPayoutSettle', valid: withAmount(payoutIds), positive: ['amount'], nonNegative: [], volume: one() },
  { name: 'merchantProceedsPayoutReverse', valid: withAmount(payoutIds), positive: ['amount'], nonNegative: [], volume: one() },
  {
    name: 'chargebackOpen',
    valid: chargebackLegs,
    positive: [],
    nonNegative: ['fromClearing', 'fromMerchantBalance'],
    volume: (i) => ({ [ASSET]: amountOf(i, 'fromClearing') + amountOf(i, 'fromMerchantBalance') }),
  },
  {
    name: 'chargebackWon',
    valid: chargebackLegs,
    positive: [],
    nonNegative: ['fromClearing', 'fromMerchantBalance'],
    volume: (i) => ({ [ASSET]: amountOf(i, 'fromClearing') + amountOf(i, 'fromMerchantBalance') }),
  },
  { name: 'chargebackShortfall', valid: withAmount(shortfallIds), positive: ['amount'], nonNegative: [], volume: one() },
  { name: 'chargebackShortfallRecovered', valid: withAmount(shortfallIds), positive: ['amount'], nonNegative: [], volume: one() },
  {
    name: 'fxConversion',
    valid: conversion,
    positive: ['fromAmount', 'toAmount'],
    nonNegative: ['feeAmount', 'spreadAmount'],
    volume: conversionVolume,
  },
  {
    name: 'fxConversionReverse',
    valid: conversion,
    positive: ['fromAmount', 'toAmount'],
    nonNegative: ['feeAmount', 'spreadAmount'],
    volume: (i) => ({ [ASSET]: 2n * amountOf(i, 'fromAmount'), [TO_ASSET]: conversionVolume(i)[TO_ASSET]! }),
  },
  {
    name: 'fxConversionLateFill',
    valid: fc
      .tuple(conversion, fc.constantFrom('merchant' as const, 'inventory' as const))
      .map(([c, funding]) => ({ ...c, auditId: 'audit-1', funding })),
    positive: ['fromAmount', 'toAmount'],
    nonNegative: ['feeAmount', 'spreadAmount'],
    volume: conversionVolume,
  },
  { name: 'fxConversionHold', valid: withAmount(conversionHoldIds), positive: ['amount'], nonNegative: [], volume: one() },
  { name: 'fxConversionRelease', valid: withAmount(conversionHoldIds), positive: ['amount'], nonNegative: [], volume: one() },
  {
    name: 'merchantFeeEarn',
    valid: feeRate.map(({ bps, grossAmount }) => ({
      module: 'pay',
      merchantId: MERCHANT,
      paymentId: 'pay-1',
      assetId: ASSET,
      grossAmount,
      rate: { bps },
    })),
    positive: ['grossAmount'],
    nonNegative: [],
    volume: (i) => ({ [ASSET]: mulBps(amountOf(i, 'grossAmount'), (i.rate as { bps: number }).bps, 'floor') }),
  },
  { name: 'payReceivedHold', valid: withAmount(receivedIds), positive: ['amount'], nonNegative: [], volume: one() },
  { name: 'payReceivedRelease', valid: wholeHold(), positive: ['amount', 'heldAmount'], nonNegative: [], volume: one() },
  {
    name: 'payReceivedReturn',
    valid: wholeHold({ payerUserId: PAYER }),
    positive: ['amount', 'heldAmount'],
    nonNegative: [],
    volume: one(),
  },
];

const PAY_RECIPE_NAME = /^(payment|merchant|chargeback|fxConversion|payReceived)/;

function debitsByAsset(entries: readonly EntryInput[]): Record<string, Amount> {
  const out: Record<string, Amount> = {};
  for (const e of entries) if (e.direction === 'debit') out[e.account.assetId] = (out[e.account.assetId] ?? 0n) + e.amount;
  return out;
}

function netByAccount(entries: readonly EntryInput[]): Map<string, Amount> {
  const out = new Map<string, Amount>();
  for (const e of entries) out.set(accountKey(e.account), (out.get(accountKey(e.account)) ?? 0n) + signedDelta(e));
  for (const [k, v] of out) if (v === 0n) out.delete(k);
  return out;
}

const entryText = (e: EntryInput): string => `${accountKey(e.account)}|${e.direction}|${e.amount}`;
const sameEntries = (a: PostRequest, b: PostRequest): boolean =>
  a.entries.map(entryText).sort().join('\n') === b.entries.map(entryText).sort().join('\n');

const deltaOn = (post: PostRequest, ref: AccountRef): Amount =>
  post.entries.filter((e) => accountKey(e.account) === accountKey(ref)).reduce((acc, e) => acc + signedDelta(e), 0n);

describe('every pay recipe, for any amount', () => {
  // Catches: a new pay recipe that ships with no amount properties; nothing else lists which recipes these properties cover.
  it('has a row here for every pay recipe the client exposes', () => {
    const exposed = Object.keys(recipes).filter((name) => PAY_RECIPE_NAME.test(name));
    expect(PAY_RECIPES.map((r) => r.name).sort()).toEqual(exposed.sort());
  });

  // Catches: a leg that drops a fee, rounds a remainder away or moves more than was asked, for amounts no fixed example
  // tries (one unit, the ceiling, odd remainders); assertValidPost only runs at post time, and existing tests use round numbers.
  it.each(PAY_RECIPES)('$name posts a valid, balanced movement of exactly the amount asked', (row) => {
    fc.assert(
      fc.property(row.valid, (input) => {
        const post = build(row.name, input);
        expect(() => assertValidPost(post)).not.toThrow();
        for (const e of post.entries) {
          expect(e.amount > 0n).toBe(true);
          expect(e.amount <= MAX_AMOUNT).toBe(true);
        }
        expect(debitsByAsset(post.entries)).toEqual(row.volume(input));
      }),
    );
  });

  // Catches: a recipe that lets a zero or negative amount through (to post nothing, or to post a movement backwards)
  // instead of refusing with a typed error; the Amount type is any bigint, so types allow both.
  it.each(PAY_RECIPES)('$name refuses a zero or negative amount with a typed error', (row) => {
    const bad = [
      ...row.positive.map((field) => fc.tuple(fc.constant(field), notPositive())),
      ...row.nonNegative.map((field) => fc.tuple(fc.constant(field), negative())),
    ];
    fc.assert(
      fc.property(row.valid, fc.oneof(...bad), (input, [field, value]) => {
        expect(() => build(row.name, { ...input, [field]: value })).toThrow(InvalidEntryError);
      }),
    );
  });

  // Catches: an amount (or anything else that changes on a retry) leaking into the idempotency key, so a retry with a
  // corrected amount books a second movement instead of being refused as a different body under the same key.
  it.each(PAY_RECIPES)('$name keys the post by its business ids alone, never by its amount', (row) => {
    fc.assert(
      fc.property(row.valid, row.valid, (a, b) => {
        const first = build(row.name, a);
        const second = build(row.name, b);
        expect(second.idempotencyKey).toBe(first.idempotencyKey);
        if (!sameEntries(first, second)) expect(postFingerprint(second)).not.toBe(postFingerprint(first));
      }),
    );
  });
});

describe('pay amounts add up', () => {
  const UNDO: ReadonlyArray<[keyof typeof recipes, keyof typeof recipes, fc.Arbitrary<Input>]> = [
    ['paymentRefund', 'paymentRefundReverse', withAmount(refundIds)],
    ['merchantProceedsPayoutHold', 'merchantProceedsPayoutReverse', withAmount(payoutIds)],
    ['chargebackOpen', 'chargebackWon', chargebackLegs],
    ['chargebackShortfall', 'chargebackShortfallRecovered', withAmount(shortfallIds)],
    ['fxConversionHold', 'fxConversionRelease', withAmount(conversionHoldIds)],
    ['payReceivedHold', 'payReceivedRelease', wholeHold()],
  ];

  // Catches: an undo that returns money to a different pot, or a different amount, than its forward step took
  // (a refund reversal landing in proceeds after a refund from clearing); each recipe alone still balances.
  it.each(UNDO)('%s then %s leaves every pot where it started', (forward, undo, valid) => {
    fc.assert(
      fc.property(valid, (input) => {
        const both = [...build(forward, input).entries, ...build(undo, input).entries];
        expect([...netByAccount(both)]).toEqual([]);
      }),
    );
  });

  // Catches: a settlement whose fee is rounded, dropped or taken twice, or that pays out a fee at or above the gross;
  // the recipe's own checks are the only thing between a bad fee and the merchant's proceeds.
  it('a settlement splits the gross into proceeds and our fee to the unit, and refuses a fee at or above the gross', () => {
    fc.assert(
      fc.property(positive(), fc.bigInt({ min: -FOUR_FIT_IN_ONE_AMOUNT, max: FOUR_FIT_IN_ONE_AMOUNT }), (gross, fee) => {
        const input = { merchantId: MERCHANT, merchantUserId: MERCHANT_USER, window: 'w-1', assetId: ASSET, gross, fee };
        if (fee < 0n || fee >= gross) {
          expect(() => recipes.merchantSettlement(input)).toThrow(InvalidEntryError);
          return;
        }
        const post = recipes.merchantSettlement(input);
        expect(deltaOn(post, merchantClearing(MERCHANT, ASSET))).toBe(-gross);
        expect(deltaOn(post, merchantProceeds(MERCHANT, ASSET))).toBe(gross - fee);
        expect(deltaOn(post, houseFees('pay', ASSET))).toBe(fee);
      }),
    );
  });

  // Catches: a fee rounded up against the merchant, a fee above the payment, a zero fee posted as a movement of nothing,
  // or a blank fee treated as zero; the rate is the owner's number and has no default (floor 8).
  it('our fee on a payment is the floor of the rate, never above the payment, and a blank or bad rate refuses', () => {
    const base = { module: 'pay', merchantId: MERCHANT, paymentId: 'pay-1', assetId: ASSET };
    fc.assert(
      fc.property(positive(), fc.integer({ min: 0, max: 10_000 }), (grossAmount, bps) => {
        const fee = (grossAmount * BigInt(bps)) / 10_000n;
        if (fee === 0n) {
          expect(() => recipes.merchantFeeEarn({ ...base, grossAmount, rate: { bps } })).toThrow(InvalidEntryError);
          return;
        }
        const post = recipes.merchantFeeEarn({ ...base, grossAmount, rate: { bps } });
        expect(deltaOn(post, houseFees('pay', ASSET))).toBe(fee);
        expect(fee <= grossAmount).toBe(true);
      }),
    );
    fc.assert(
      fc.property(positive(), fc.constantFrom<{ bps?: number | null }>({}, { bps: null }, { bps: undefined }), (grossAmount, rate) => {
        let thrown: unknown;
        try {
          recipes.merchantFeeEarn({ ...base, grossAmount, rate });
        } catch (err) {
          thrown = err;
        }
        expect(thrown).toBeInstanceOf(MerchantFeeUnsetError);
        expect((thrown as MerchantFeeUnsetError).code).toBe(MERCHANT_FEE_UNSET_CODE);
      }),
    );
    fc.assert(
      fc.property(
        positive(),
        fc.oneof(
          fc.integer({ min: -1_000_000, max: -1 }),
          fc.integer({ min: 10_001, max: 1_000_000 }),
          fc.double({ min: 0.01, max: 9_999.99, noInteger: true }),
        ),
        (grossAmount, bps) => {
          expect(() => recipes.merchantFeeEarn({ ...base, grossAmount, rate: { bps } })).toThrow(InvalidEntryError);
        },
      ),
    );
  });

  // Catches: a conversion that books the merchant more than the venue delivered, or loses the fee or spread in the
  // to-asset; per-asset balance alone would still pass if the merchant leg absorbed the fee.
  it('a conversion pays the merchant exactly the net amount and us exactly the fee and spread', () => {
    fc.assert(
      fc.property(conversion, (input) => {
        const post = recipes.fxConversion(input);
        expect(deltaOn(post, userAvailable(MERCHANT_USER, TO_ASSET))).toBe(input.toAmount);
        expect(deltaOn(post, houseFees('pay', TO_ASSET))).toBe(input.feeAmount + input.spreadAmount);
        expect(deltaOn(post, venueBoundary(VENUE, TO_ASSET))).toBe(-(input.toAmount + input.feeAmount + input.spreadAmount));
        expect(deltaOn(post, venueBoundary(VENUE, ASSET))).toBe(input.fromAmount);
      }),
    );
  });
});

type Op =
  | { t: 'capture'; amount: Amount }
  | { t: 'settle'; gross: Amount; feeShare: number }
  | { t: 'refund'; amount: Amount; source: 'clearing' | 'settled' }
  | { t: 'payoutHold'; amount: Amount }
  | { t: 'payoutEnd'; pick: number; settle: boolean }
  | { t: 'chargeback'; fromClearing: Amount; fromMerchantBalance: Amount };

const potDrainingAmount = () => fc.bigInt({ min: 1n, max: 1_000n });
const op: fc.Arbitrary<Op> = fc.oneof(
  potDrainingAmount().map((amount) => ({ t: 'capture' as const, amount })),
  fc
    .tuple(fc.bigInt({ min: 2n, max: 1_000n }), fc.integer({ min: 0, max: 99 }))
    .map(([gross, feeShare]) => ({ t: 'settle' as const, gross, feeShare })),
  fc
    .tuple(potDrainingAmount(), fc.constantFrom('clearing' as const, 'settled' as const))
    .map(([amount, source]) => ({ t: 'refund' as const, amount, source })),
  potDrainingAmount().map((amount) => ({ t: 'payoutHold' as const, amount })),
  fc.tuple(fc.nat(), fc.boolean()).map(([pick, settle]) => ({ t: 'payoutEnd' as const, pick, settle })),
  fc
    .tuple(fc.bigInt({ min: 0n, max: 1_000n }), fc.bigInt({ min: 0n, max: 1_000n }))
    .filter(([c, m]) => c + m > 0n)
    .map(([fromClearing, fromMerchantBalance]) => ({ t: 'chargeback' as const, fromClearing, fromMerchantBalance })),
);

describe('a merchant payment book, step by random step', () => {
  // Catches: a pay recipe that leaves money nowhere (a pot that no longer adds up to what came in minus what went out),
  // or a refused step that half-posts; recipe-level properties check one post at a time, never a sequence of them.
  it('keeps every unit of the merchant’s money accounted for, and a refused step changes nothing', async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(op, { minLength: 1, maxLength: 30 }), async (ops) => {
        const ledger = new MemoryLedger();
        const model = { clearing: 0n, proceeds: 0n, fees: 0n, rail: 0n };
        const holds: Array<{ id: string; amount: Amount }> = [];

        for (const [n, step] of ops.entries()) {
          let post: PostRequest | null = null;
          let fits = true;
          const next = { ...model };
          let nextHolds = holds;
          if (step.t === 'capture') {
            post = recipes.paymentCapture({ ...captureIds, paymentId: `p-${n}`, amount: step.amount });
            next.clearing += step.amount;
            next.rail -= step.amount;
          } else if (step.t === 'settle') {
            const fee = (step.gross * BigInt(step.feeShare)) / 100n;
            post = recipes.merchantSettlement({
              merchantId: MERCHANT,
              merchantUserId: MERCHANT_USER,
              window: `w-${n}`,
              assetId: ASSET,
              gross: step.gross,
              fee,
            });
            fits = model.clearing >= step.gross;
            next.clearing -= step.gross;
            next.proceeds += step.gross - fee;
            next.fees += fee;
          } else if (step.t === 'refund') {
            post = recipes.paymentRefund({
              refundId: `r-${n}`,
              paymentId: 'p-0',
              merchantId: MERCHANT,
              merchantUserId: MERCHANT_USER,
              assetId: ASSET,
              rail: RAIL,
              amount: step.amount,
              source: step.source,
              settledPot: 'proceeds',
            });
            const pot = step.source === 'clearing' ? 'clearing' : 'proceeds';
            fits = model[pot] >= step.amount;
            next[pot] -= step.amount;
            next.rail += step.amount;
          } else if (step.t === 'payoutHold') {
            const id = `s-${n}:1`;
            post = recipes.merchantProceedsPayoutHold({ ...payoutIds, withdrawalId: id, amount: step.amount });
            fits = model.proceeds >= step.amount;
            next.proceeds -= step.amount;
            nextHolds = [...holds, { id, amount: step.amount }];
          } else if (step.t === 'payoutEnd') {
            if (holds.length === 0) continue;
            const hold = holds[step.pick % holds.length]!;
            const ids = { ...payoutIds, withdrawalId: hold.id, amount: hold.amount };
            post = step.settle ? recipes.merchantProceedsPayoutSettle(ids) : recipes.merchantProceedsPayoutReverse(ids);
            if (step.settle) next.rail += hold.amount;
            else next.proceeds += hold.amount;
            nextHolds = holds.filter((h) => h !== hold);
          } else {
            post = recipes.chargebackOpen({ ...chargebackIds, disputeId: `d-${n}`, ...step, settledPot: 'proceeds' });
            fits = model.clearing >= step.fromClearing && model.proceeds >= step.fromMerchantBalance;
            next.clearing -= step.fromClearing;
            next.proceeds -= step.fromMerchantBalance;
            next.rail += step.fromClearing + step.fromMerchantBalance;
          }

          if (fits) {
            await ledger.post(post);
            Object.assign(model, next);
            holds.splice(0, holds.length, ...nextHolds);
          } else {
            await expect(ledger.post(post)).rejects.toBeInstanceOf(InsufficientFundsError);
          }

          const held = holds.reduce((acc, h) => acc + h.amount, 0n);
          const bal = async (ref: AccountRef) => (await ledger.balance(ref)).amount;
          expect(await bal(merchantClearing(MERCHANT, ASSET))).toBe(model.clearing);
          expect(await bal(merchantProceeds(MERCHANT, ASSET))).toBe(model.proceeds);
          expect(await bal(houseFees('pay', ASSET))).toBe(model.fees);
          expect(await bal(railBoundary(RAIL, ASSET))).toBe(model.rail);
          for (const h of holds) expect(await bal(payoutHoldPot(MERCHANT, ASSET, h.id))).toBe(h.amount);
          expect(model.clearing + model.proceeds + held + model.fees + model.rail).toBe(0n);
        }
        expect(ledger.reconcile()).toEqual({ ok: true });
      }),
      { numRuns: 60 },
    );
  });
});
