import { describe, expect, it } from 'vitest';
import { formatAmount, MAX_AMOUNT, parseAmount, SCALE, type Amount } from '@intafaced/ledger-client';
import { approvalBindsItsColumns, payoutPayloadHash, type PayoutApprovalBinding, type PayoutPayload } from './approval-gate.js';

function seededMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomAmount(next: () => number): Amount {
  const digits = 1 + Math.floor(next() * 37);
  let text = '';
  for (let i = 0; i < digits; i++) text += String(Math.floor(next() * 10));
  const value = BigInt(text) % MAX_AMOUNT;
  return value === 0n ? 1n : value;
}

const BASE: PayoutPayload = {
  merchantId: '11111111-1111-4111-8111-111111111111',
  settlementId: '22222222-2222-4222-8222-222222222222',
  assetCode: 'USDT',
  amount: parseAmount('60'),
  railId: 'crypto-native',
  destination: { kind: 'crypto', ref: '0x0000000000000000000000000000000000000f01' },
};

function rowOf(payload: PayoutPayload, over: Partial<PayoutApprovalBinding> = {}): PayoutApprovalBinding {
  return {
    merchant_id: payload.merchantId,
    settlement_id: payload.settlementId,
    asset_code: payload.assetCode,
    amount: formatAmount(payload.amount),
    rail_id: payload.railId,
    destination_kind: payload.destination.kind,
    destination_ref: payload.destination.ref,
    payload_hash: payoutPayloadHash(payload),
    ...over,
  };
}

describe('a payout approval binds the exact amount (PH-merchant-19)', () => {
  // Catches: a payout hash that rounds or drops part of the amount (a Number, a fixed scale, a trimmed fraction), so an approval for A matches B; money, and every other approval test uses round amounts.
  it('over seeded amounts, two different amounts never share a hash down to one minor unit, and the database form of one amount keeps it', () => {
    for (const seed of [1, 7, 19, 2026, 0xdecaf]) {
      const next = seededMulberry32(seed);
      for (let i = 0; i < 300; i++) {
        const a = randomAmount(next);
        const b = randomAmount(next);
        const ha = payoutPayloadHash({ ...BASE, amount: a });
        if (a !== b) expect(payoutPayloadHash({ ...BASE, amount: b }), `seed ${seed}`).not.toBe(ha);
        expect(payoutPayloadHash({ ...BASE, amount: a + 1n })).not.toBe(ha);
        if (a > 1n) expect(payoutPayloadHash({ ...BASE, amount: a - 1n })).not.toBe(ha);
        const padded = `${a / SCALE}.${(a % SCALE).toString().padStart(18, '0')}`;
        expect(payoutPayloadHash({ ...BASE, amount: parseAmount(padded) })).toBe(ha);
      }
    }
  });

  // Catches: a guard or checker that trusts a row whose stored amount, asset, rail or destination differs from the payload hash it carries, so the checker approves one payout and another one moves; no other test builds such a row.
  it('a row binds only when its own columns hash to its payload hash, and an amount the ledger cannot carry never binds', () => {
    expect(approvalBindsItsColumns(rowOf(BASE))).toBe(true);
    expect(approvalBindsItsColumns(rowOf(BASE, { amount: '60.000000000000000000' }))).toBe(true);
    expect(approvalBindsItsColumns(rowOf(BASE, { destination_ref: BASE.destination.ref.toUpperCase().replace('0X', '0x') }))).toBe(true);
    for (const over of [
      { amount: '6' },
      { amount: '60.000000000000000001' },
      { payload_hash: payoutPayloadHash({ ...BASE, amount: parseAmount('600') }) },
      { asset_code: 'USDC' },
      { rail_id: 'bank-payout' },
      { destination_kind: 'bank' },
      { destination_ref: '0x0000000000000000000000000000000000000f02' },
      { settlement_id: '33333333-3333-4333-8333-333333333333' },
      { merchant_id: '44444444-4444-4444-8444-444444444444' },
      { amount: 'abc' },
      { amount: '1.0000000000000000001' },
      { amount: `${MAX_AMOUNT}0` },
    ] satisfies Array<Partial<PayoutApprovalBinding>>) {
      expect(approvalBindsItsColumns(rowOf(BASE, over)), JSON.stringify(over)).toBe(false);
    }
  });
});
