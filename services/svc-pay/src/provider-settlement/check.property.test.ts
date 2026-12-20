import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '@intafaced/ledger-client';
import { checkProviderSettlement, type ProviderContractVersion } from './check.js';
import type { ProviderSettlementFile, ProviderSettlementLine } from './file.js';

const cents = (c: bigint) => formatAmount(c * 10n ** 16n);
const halfUpDiv = (n: bigint, d: bigint) => (n * 2n + d) / (2n * d);

const contractArb = fc.record({
  bps: fc.integer({ min: 0, max: 1_000 }),
  fixedCents: fc.integer({ min: 0, max: 500 }),
  reserveBps: fc.integer({ min: 0, max: 2_000 }),
  holdDays: fc.integer({ min: 0, max: 180 }),
});

type Terms = { bps: number; fixedCents: number; reserveBps: number; holdDays: number };

const contractOf = (t: Terms): ProviderContractVersion[] => [
  {
    providerId: 'test-provider',
    version: 'TEST-prop',
    effectiveFrom: '2026-01-01',
    feeSchedule: [{ method: 'card', currency: 'USD', percentBps: t.bps, fixed: cents(BigInt(t.fixedCents)) }],
    reserve: { rollingReserveBps: t.reserveBps, holdDays: t.holdDays },
    rounding: { decimals: 2, mode: 'half-up' },
  },
];

function honestCharge(t: Terms, i: number, grossCents: bigint): ProviderSettlementLine {
  const fee = halfUpDiv(grossCents * BigInt(t.bps) + BigInt(t.fixedCents) * 10_000n, 10_000n);
  const reserve = halfUpDiv(grossCents * BigInt(t.reserveBps), 10_000n);
  return {
    lineId: `l${i}`,
    kind: 'charge',
    paymentRef: `p${i}`,
    method: 'card',
    currency: 'USD',
    gross: cents(grossCents),
    fee: cents(fee),
    reserveHeld: cents(reserve),
    net: cents(grossCents - fee - reserve),
    valueDate: '2026-03-02',
    heldOn: null,
  };
}

const fileOf = (lines: ProviderSettlementLine[], payoutTotal?: string): ProviderSettlementFile => ({
  providerId: 'test-provider',
  fileId: 'f-prop',
  currency: 'USD',
  payoutTotal: payoutTotal ?? formatAmount(lines.reduce((s, l) => s + parseAmount(l.net), 0n)),
  lines,
});

const grossesArb = fc.array(fc.bigInt({ min: 1n, max: 100_000_000n }), { minLength: 1, maxLength: 20 });

describe('provider settlement check, properties', () => {
  it('a file that keeps the contract is clean, and its lines net to its payout', () => {
    fc.assert(
      fc.property(contractArb, grossesArb, (t, grosses) => {
        const lines = grosses.map((g, i) => honestCharge(t, i, g));
        const r = checkProviderSettlement(fileOf(lines), contractOf(t));
        expect(r.breaks).toEqual([]);
        expect(r.clean).toBe(true);
        expect(r.totals.linesNet).toBe(r.totals.payout);
      }),
    );
  });

  it('a fee moved by any amount on one line is one fee break there, its difference exactly that amount', () => {
    fc.assert(
      fc.property(
        contractArb,
        grossesArb,
        fc.nat(),
        fc.bigInt({ min: -1_000n, max: 1_000n }).filter((d) => d !== 0n),
        (t, grosses, pick, delta) => {
          const lines = grosses.map((g, i) => honestCharge(t, i, g));
          const at = pick % lines.length;
          const l = lines[at]!;
          lines[at] = {
            ...l,
            fee: formatAmount(parseAmount(l.fee) + delta * 10n ** 16n),
            net: formatAmount(parseAmount(l.net) - delta * 10n ** 16n),
          };
          const r = checkProviderSettlement(fileOf(lines), contractOf(t));
          expect(r.breaks).toHaveLength(1);
          expect(r.breaks[0]).toMatchObject({ code: 'fee_mismatch', lineId: l.lineId, difference: cents(delta) });
          expect(r.totals.feeOverContract).toBe(cents(delta));
        },
      ),
    );
  });

  it('every amount break says reported = expected + difference, and the payout breaks only when it differs from the lines', () => {
    const lineArb = fc.record({
      gross: fc.bigInt({ min: 1n, max: 1_000_000n }),
      fee: fc.bigInt({ min: -100n, max: 10_000n }),
      reserve: fc.bigInt({ min: -100n, max: 100_000n }),
      netSkew: fc.bigInt({ min: -5n, max: 5n }),
    });
    fc.assert(
      fc.property(
        contractArb,
        fc.array(lineArb, { minLength: 1, maxLength: 12 }),
        fc.bigInt({ min: -5n, max: 5n }),
        (t, raw, payoutSkew) => {
          const lines: ProviderSettlementLine[] = raw.map((x, i) => ({
            ...honestCharge(t, i, x.gross),
            fee: cents(x.fee),
            reserveHeld: cents(x.reserve),
            net: cents(x.gross - x.fee - x.reserve + x.netSkew),
          }));
          const sumNet = raw.reduce((s, x) => s + x.gross - x.fee - x.reserve + x.netSkew, 0n);
          const r = checkProviderSettlement(fileOf(lines, cents(sumNet + payoutSkew)), contractOf(t));
          expect(r.totals.linesNet).toBe(cents(sumNet));
          for (const b of r.breaks) {
            if ('expected' in b && 'reported' in b && 'difference' in b) {
              expect(parseAmount(b.expected) + parseAmount(b.difference)).toBe(parseAmount(b.reported));
              expect(b.difference).not.toBe('0');
            }
          }
          expect(r.breaks.some((b) => b.code === 'payout_mismatch')).toBe(payoutSkew !== 0n);
          expect(r.breaks.filter((b) => b.code === 'net_mismatch').length).toBe(raw.filter((x) => x.netSkew !== 0n).length);
          expect(r.clean).toBe(r.breaks.length === 0);
        },
      ),
    );
  });

  it('a release is early exactly when fewer than the contracted hold days have passed', () => {
    fc.assert(
      fc.property(contractArb, fc.integer({ min: 0, max: 400 }), (t, waited) => {
        const heldOn = '2026-01-01';
        const valueDate = new Date(Date.UTC(2026, 0, 1 + waited)).toISOString().slice(0, 10);
        const line: ProviderSettlementLine = {
          lineId: 'r1',
          kind: 'reserve_release',
          paymentRef: 'p0',
          method: '',
          currency: 'USD',
          gross: '10',
          fee: '0',
          reserveHeld: '0',
          net: '10',
          valueDate,
          heldOn,
        };
        const r = checkProviderSettlement(fileOf([line]), contractOf(t));
        expect(r.breaks.map((b) => b.code)).toEqual(waited < t.holdDays ? ['reserve_released_early'] : []);
      }),
    );
  });
});
