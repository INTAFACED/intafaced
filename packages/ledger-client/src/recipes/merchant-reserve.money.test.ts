import { describe, expect, it } from 'vitest';
import { houseFees, insuranceFund, merchantClearing, merchantProceeds, railBoundary } from '../accounts.js';
import { IDEMPOTENCY_CONFLICT_CODE } from '../client.js';
import { MemoryLedger } from '../memory-ledger.js';
import { mulBps, type Amount } from '../money.js';
import { LedgerError, type AccountRef } from '../types.js';
import { recipes } from './index.js';
import {
  MERCHANT_RESERVE_NOT_DUE_CODE,
  MERCHANT_RESERVE_OVER_USE_CODE,
  MERCHANT_RESERVE_PARTIAL_RELEASE_CODE,
  merchantReserveAccount,
  merchantReserveHold,
  merchantReserveRelease,
  merchantReserveUse,
  type MerchantReserveCover,
} from './merchant-reserve.js';

const MERCHANT = '55555555-5555-4555-8555-555555555555';
const MERCHANT_USER = '66666666-6666-4666-8666-666666666666';
const ASSET = 'USDT';
const RAIL = 'card-sandbox';
const DAY_MS = 86_400_000;
const BASE_MS = Date.parse('2026-12-01T00:00:00.000Z');
const UNIT = 10n ** 12n;

function prng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Tranche {
  readonly window: string;
  readonly net: Amount;
  readonly settledAt: string;
  readonly bps: number;
  readonly holdDays: number;
  held: Amount;
  used: Amount;
  released: Amount;
  holdPosted: boolean;
  releaseDueAt: string | null;
}

interface Use {
  readonly window: string;
  readonly lossId: string;
  readonly cover: MerchantReserveCover;
  readonly amount: Amount;
}

function codeOf(err: unknown): string {
  if (err instanceof LedgerError) return err.code;
  throw err;
}

const seen = new Map<string, number>();
const saw = (what: string) => seen.set(what, (seen.get(what) ?? 0) + 1);

async function walk(seed: number): Promise<void> {
  const rnd = prng(seed);
  const int = (n: number) => Math.floor(rnd() * n);
  const amountUpTo = (cap: Amount) => (cap <= 0n ? 0n : (BigInt(int(1_000_001)) * cap) / 1_000_000n);
  const ledger = new MemoryLedger();
  const bal = async (ref: AccountRef) => (await ledger.balance(ref)).amount;

  const tranches: Tranche[] = [];
  const windows = 1 + int(4);
  for (let i = 0; i < windows; i++) {
    const window = `w${seed}-${i}`;
    const gross = BigInt(1 + int(1_000_000)) * UNIT;
    const fee = BigInt(int(50)) * UNIT > gross / 2n ? 0n : BigInt(int(50)) * UNIT;
    await ledger.post(
      recipes.paymentCapture({
        paymentId: `p-${window}`,
        merchantId: MERCHANT,
        assetId: ASSET,
        amount: gross,
        rail: RAIL,
        railRef: `r-${window}`,
      }),
    );
    await ledger.post(
      recipes.merchantSettlement({ merchantId: MERCHANT, merchantUserId: MERCHANT_USER, window, assetId: ASSET, gross, fee }),
    );
    tranches.push({
      window,
      net: gross - fee,
      settledAt: new Date(BASE_MS + i * DAY_MS).toISOString(),
      bps: [0, 1, 500, 1000, 2500, 10_000, int(10_001)][int(7)]!,
      holdDays: int(31),
      held: 0n,
      used: 0n,
      released: 0n,
      holdPosted: false,
      releaseDueAt: null,
    });
  }
  const totalNet = tranches.reduce((s, t) => s + t.net, 0n);
  const totalGross = (await bal(railBoundary(RAIL, ASSET))) * -1n;
  const uses = new Map<string, Use>();
  let usedAtRail = 0n;
  let usedAtInsurance = 0n;

  const check = async (step: string) => {
    const reserves = await Promise.all(tranches.map((t) => bal(merchantReserveAccount(MERCHANT, ASSET, t.window))));
    const proceeds = await bal(merchantProceeds(MERCHANT, ASSET));
    tranches.forEach((t, i) => {
      expect(reserves[i], `${step}: ${t.window} holds what was held less what was used and released`).toBe(t.held - t.used - t.released);
      expect(reserves[i]! >= 0n, `${step}: ${t.window} never below zero`).toBe(true);
      expect(t.used + t.released <= t.held, `${step}: ${t.window} never pays out more than it held`).toBe(true);
      if (t.released > 0n) expect(reserves[i], `${step}: a released reserve is empty`).toBe(0n);
    });
    const merchantTotal = proceeds + reserves.reduce((s, r) => s + r, 0n);
    expect(merchantTotal, `${step}: the merchant keeps every net settled less each loss taken`).toBe(
      totalNet - usedAtRail - usedAtInsurance,
    );
    expect(await bal(railBoundary(RAIL, ASSET)), `${step}: the rail got each loss covered there`).toBe(-totalGross + usedAtRail);
    expect(await bal(insuranceFund(ASSET)), `${step}: the insurance fund got each loss covered back to it`).toBe(usedAtInsurance);
    const book =
      merchantTotal +
      (await bal(merchantClearing(MERCHANT, ASSET))) +
      (await bal(railBoundary(RAIL, ASSET))) +
      (await bal(insuranceFund(ASSET))) +
      (await bal(houseFees('pay', ASSET)));
    expect(book, `${step}: nothing is made or lost`).toBe(0n);
  };

  for (let step = 0; step < 60; step++) {
    const t = tranches[int(tranches.length)]!;
    const reserveRef = merchantReserveAccount(MERCHANT, ASSET, t.window);
    const op = int(5);
    const label = `seed ${seed} step ${step} op ${op} ${t.window}`;

    if (op === 0) {
      let post;
      try {
        post = merchantReserveHold({
          merchantId: MERCHANT,
          assetId: ASSET,
          window: t.window,
          settledNet: t.net,
          terms: { rollingReserveBps: t.bps, holdDays: t.holdDays },
          settledAt: t.settledAt,
        });
      } catch (err) {
        expect(codeOf(err), label).toBe('ledger.invalid_entry');
        expect(mulBps(t.net, t.bps, 'floor'), `${label}: only a zero reserve is refused`).toBe(0n);
        saw('hold refused: zero');
        continue;
      }
      const amount = mulBps(t.net, t.bps, 'floor');
      expect(amount <= t.net, label).toBe(true);
      const proceedsNow = await bal(merchantProceeds(MERCHANT, ASSET));
      try {
        await ledger.post(post);
        saw(t.holdPosted ? 'hold replayed' : 'hold posted');
        if (!t.holdPosted) {
          t.holdPosted = true;
          t.held = amount;
          t.releaseDueAt = String(post.meta!.releaseDueAt);
        }
      } catch (err) {
        expect(codeOf(err), label).toBe('ledger.insufficient_funds');
        expect(t.holdPosted, label).toBe(false);
        expect(proceedsNow < amount, `${label}: a hold is refused only when proceeds cannot cover it`).toBe(true);
      }
    } else if (op === 1 || op === 2) {
      const remaining = await bal(reserveRef);
      const stale = int(4) === 0;
      const said = stale ? remaining + BigInt(1 + int(5)) * UNIT : remaining;
      const amount = amountUpTo((said * 3n) / 2n);
      const lossId = `dsp-${int(6)}`;
      const cover: MerchantReserveCover = int(2) === 0 ? { to: 'rail', rail: RAIL } : { to: 'insurance' };
      let post;
      try {
        post = merchantReserveUse({
          merchantId: MERCHANT,
          assetId: ASSET,
          window: t.window,
          lossKind: 'chargeback',
          lossId,
          cover,
          amount,
          remaining: said,
        });
      } catch (err) {
        const code = codeOf(err);
        if (amount === 0n || said === 0n) expect(code, label).toBe('ledger.invalid_entry');
        else expect(code, label).toBe(MERCHANT_RESERVE_OVER_USE_CODE);
        saw(`use refused: ${code}`);
        continue;
      }
      expect(amount <= said, `${label}: the recipe never takes more than the caller says the reserve holds`).toBe(true);
      const key = `${t.window}:${lossId}`;
      const prior = uses.get(key);
      try {
        await ledger.post(post);
        saw(prior ? 'use replayed' : `use posted: ${cover.to}`);
        if (prior) {
          expect(prior, `${label}: only the same loss replays`).toEqual({ window: t.window, lossId, cover, amount });
        } else {
          expect(amount <= remaining, `${label}: a loss is never taken beyond what the reserve holds`).toBe(true);
          uses.set(key, { window: t.window, lossId, cover, amount });
          t.used += amount;
          if (cover.to === 'rail') usedAtRail += amount;
          else usedAtInsurance += amount;
        }
      } catch (err) {
        const code = codeOf(err);
        saw(`use refused by the ledger: ${code}`);
        if (prior) expect(code, label).toBe(IDEMPOTENCY_CONFLICT_CODE);
        else {
          expect(code, label).toBe('ledger.insufficient_funds');
          expect(amount > remaining, label).toBe(true);
        }
      }
    } else if (op === 3) {
      const remaining = await bal(reserveRef);
      const stale = int(4) === 0;
      const said = stale ? remaining + BigInt(1 + int(5)) * UNIT : remaining;
      const partial = int(5) === 0;
      const amount = partial && said > 1n ? said - 1n : said;
      const now = new Date(BASE_MS + int(40) * DAY_MS).toISOString();
      const dueAt = t.releaseDueAt ?? new Date(Date.parse(t.settledAt) + t.holdDays * DAY_MS).toISOString();
      let post;
      try {
        post = merchantReserveRelease({
          merchantId: MERCHANT,
          assetId: ASSET,
          window: t.window,
          amount,
          remaining: said,
          releaseDueAt: dueAt,
          now,
        });
      } catch (err) {
        const code = codeOf(err);
        if (amount === 0n || said === 0n) expect(code, label).toBe('ledger.invalid_entry');
        else if (Date.parse(now) < Date.parse(dueAt)) expect(code, label).toBe(MERCHANT_RESERVE_NOT_DUE_CODE);
        else expect(code, label).toBe(MERCHANT_RESERVE_PARTIAL_RELEASE_CODE);
        saw(`release refused: ${code}`);
        continue;
      }
      expect(Date.parse(now) >= Date.parse(dueAt), `${label}: never released before it is due`).toBe(true);
      expect(amount, `${label}: released whole`).toBe(said);
      try {
        await ledger.post(post);
        saw(t.released === 0n ? 'release posted' : 'release replayed');
        if (t.released === 0n) {
          expect(amount, `${label}: a release empties the reserve`).toBe(remaining);
          t.released = amount;
        } else {
          expect(amount, `${label}: only the same release replays`).toBe(t.released);
        }
      } catch (err) {
        const code = codeOf(err);
        saw(`release refused by the ledger: ${code}`);
        if (t.released > 0n) expect(code, label).toBe(IDEMPOTENCY_CONFLICT_CODE);
        else {
          expect(code, label).toBe('ledger.insufficient_funds');
          expect(amount > remaining, label).toBe(true);
        }
      }
    } else {
      const replay = [...uses.values()].find((u) => u.window === t.window);
      if (replay) {
        const before = await bal(reserveRef);
        await ledger.post(
          merchantReserveUse({
            merchantId: MERCHANT,
            assetId: ASSET,
            window: t.window,
            lossKind: 'chargeback',
            lossId: replay.lossId,
            cover: replay.cover,
            amount: replay.amount,
            remaining: replay.amount,
          }),
        );
        expect(await bal(reserveRef), `${label}: a retried loss books once`).toBe(before);
        saw('use retried');
      }
    }
    await check(label);
  }
}

describe('merchant rolling reserve invariant', () => {
  // Catches: merchant money made or lost across holds, losses and releases in any order — a release after a loss paying
  // out the original hold, a stale read overdrawing a reserve, a retried loss booking twice, a release before it is due
  // or in part; each post balances alone, so only a run of them checked against what was settled shows it (floor 3).
  it('across random holds, losses, releases, retries and stale reads, the reserve conserves the merchant’s money', async () => {
    for (let seed = 1; seed <= 60; seed++) await walk(seed);
    const missed = [
      'hold posted',
      'hold refused: zero',
      'use posted: rail',
      'use posted: insurance',
      'use retried',
      'use refused: ledger.invalid_entry',
      `use refused: ${MERCHANT_RESERVE_OVER_USE_CODE}`,
      'use refused by the ledger: ledger.insufficient_funds',
      `use refused by the ledger: ${IDEMPOTENCY_CONFLICT_CODE}`,
      'release posted',
      'release refused: ledger.invalid_entry',
      `release refused: ${MERCHANT_RESERVE_NOT_DUE_CODE}`,
      `release refused: ${MERCHANT_RESERVE_PARTIAL_RELEASE_CODE}`,
      'release refused by the ledger: ledger.insufficient_funds',
      `release refused by the ledger: ${IDEMPOTENCY_CONFLICT_CODE}`,
    ].filter((branch) => !seen.has(branch));
    expect(missed, `the walk reached every branch; seen ${JSON.stringify([...seen])}`).toEqual([]);
  });
});
