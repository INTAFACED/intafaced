import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { houseFees } from '../accounts.js';
import { accountKey, assertValidPost, postFingerprint, signedDelta } from '../client.js';
import { MAX_AMOUNT, mulBps, type Amount } from '../money.js';
import { InvalidEntryError, type AccountRef, type EntryInput, type PostRequest } from '../types.js';
import { MERCHANT_FEE_UNSET_CODE, MerchantFeeUnsetError } from './merchant-fee.js';
import { recipes } from './index.js';

const MERCHANT = '22222222-2222-4222-8222-222222222222';
const ASSET = 'USD';

const FOUR_FIT_IN_ONE_AMOUNT = MAX_AMOUNT / 4n;
const positive = (): fc.Arbitrary<Amount> => fc.bigInt({ min: 1n, max: FOUR_FIT_IN_ONE_AMOUNT });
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

const build = (name: keyof typeof recipes, input: Input): PostRequest => {
  const recipe: unknown = Reflect.get(recipes, name);
  if (typeof recipe !== 'function') throw new Error(`no recipe ${name}`);
  return recipe(input);
};
const amountOf = (input: Input, field: string): Amount => input[field] as Amount;

const feeRate = fc
  .integer({ min: 1, max: 10_000 })
  .chain((bps) =>
    fc
      .bigInt({ min: (10_000n + BigInt(bps) - 1n) / BigInt(bps), max: FOUR_FIT_IN_ONE_AMOUNT })
      .map((grossAmount) => ({ bps, grossAmount })),
  );

const PAY_RECIPES: readonly PayRecipe[] = [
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
];

const PAY_RECIPE_NAME = /^(pay|merchant|chargeback|fxConversion)/;

function debitsByAsset(entries: readonly EntryInput[]): Record<string, Amount> {
  const out: Record<string, Amount> = {};
  for (const e of entries) if (e.direction === 'debit') out[e.account.assetId] = (out[e.account.assetId] ?? 0n) + e.amount;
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
});
