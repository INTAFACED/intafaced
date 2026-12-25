import { describe, expect, it } from 'vitest';
import type { DraftImpact } from '../plug.ts';
import { impactLine } from './draft-impact-words.ts';

const baseImpact = (over: Partial<DraftImpact>): DraftImpact => ({
  status: 'safe',
  unknownReasons: [],
  withdrawableBefore: '10000',
  withdrawableAfter: '8000',
  tradesInDanger: [],
  billsInDanger: [],
  smallestCut: { is: 'none_needed', maxSafeSize: '1', minCutBase: '0', minCutQuote: '0', belowMinOrder: false },
  ...over,
});

describe('draft-impact-words', () => {
  it('stays completely quiet when safe, and reports honest unknown when sized with context but impact is missing', () => {
    expect(impactLine(baseImpact({ status: 'safe' }), { base: 'BTC', price: '90000' })).toBeNull();
    expect(impactLine(undefined, { base: 'BTC', sized: true, hasContext: false })).toBeNull();
    // Non-open drafts (e.g. a coin sale with do: 'close') pass sized: false and stay quiet even with open positions/bills
    expect(impactLine(undefined, { base: 'BTC', sized: false, hasContext: true })).toBeNull();
    expect(impactLine(undefined, { base: 'BTC', sized: true, hasContext: true })).toEqual({
      sentence: 'Other trades and bills can’t be checked right now.',
      warn: false,
      cutLabel: null,
      safeBase: null,
      safeQuote: null,
    });
  });

  it('writes one clear sentence for a bill breached before liquidation with a floored safe quote cut', () => {
    const out = impactLine(
      baseImpact({
        status: 'danger',
        billsInDanger: [
          {
            id: 'rent',
            name: 'Rent on the 1st',
            amount: '2500',
            dueDays: 4,
            shortfallBefore: '0',
            shortfallAfter: '1540.5',
            beforeLiquidation: true,
          },
        ],
        smallestCut: {
          is: 'cut',
          maxSafeSize: '0.829',
          minCutBase: '0.171',
          minCutQuote: '15390',
          belowMinOrder: false,
        },
      }),
      { base: 'BTC', price: '90000' },
    );
    expect(out?.warn).toBe(true);
    expect(out?.sentence).toBe('Puts Rent on the 1st (in 4d) $1,540.50 short — before any liquidation. Cut by $15,390 to keep it safe.');
    expect(out?.cutLabel).toBe('Cut to $74,610');
    expect(out?.safeBase).toBe('0.829');
    expect(out?.safeQuote).toBe('74610');
  });

  it('writes one sentence for another trade whose liquidation moves past its stop, including sub-dollar coins without false $0.00', () => {
    const out = impactLine(
      baseImpact({
        status: 'danger',
        tradesInDanger: [
          {
            market: 'ETH-PERP',
            side: 'long',
            liqBefore: '2512.9',
            liqAfter: '2751',
            roomBefore: '0.162',
            roomAfter: '0.083',
            reasons: ['stop_invalidated', 'near_liquidation'],
          },
        ],
        smallestCut: {
          is: 'cut',
          maxSafeSize: '1.1',
          minCutBase: '0.9',
          minCutQuote: '81000',
          belowMinOrder: false,
        },
      }),
      { base: 'BTC', price: '90000' },
    );
    expect(out?.sentence).toBe('Pulls ETH liquidation to $2,751, past its stop. Cut by $81,000 to keep ETH safe.');
    expect(out?.cutLabel).toBe('Cut to $99,000');

    const cheap = impactLine(
      baseImpact({
        status: 'danger',
        tradesInDanger: [
          {
            market: 'PUMP-PERP',
            side: 'long',
            liqBefore: '0.0025',
            liqAfter: '0.0031',
            roomBefore: '0.2',
            roomAfter: '0.05',
            reasons: ['stop_invalidated'],
          },
        ],
        smallestCut: { is: 'cut', maxSafeSize: '8000', minCutBase: '2000', minCutQuote: '200', belowMinOrder: false },
      }),
      { base: 'DOGE', price: '0.1', unit: 'coin' },
    );
    expect(cheap?.sentence).toContain('Pulls PUMP liquidation to $0.0031, past its stop.');
    expect(cheap?.cutLabel).toBe('Cut to 8000 DOGE');
  });

  it('translates engine unknown reasons into plain words without jargon', () => {
    const unk = baseImpact({
      status: 'unknown',
      unknownReasons: ['Market BTC-PERP cross withdrawal floor rate is unknown.'],
      smallestCut: { is: 'unknown', maxSafeSize: null, minCutBase: null, minCutQuote: null, belowMinOrder: false },
    });
    expect(impactLine(unk, { base: 'BTC', hasContext: false })).toBeNull();
    expect(impactLine(unk, { base: 'BTC', hasContext: true })).toEqual({
      sentence: 'Other trades and bills can’t be checked right now: the exchange’s margin rules aren’t loaded yet.',
      warn: false,
      cutLabel: null,
      safeBase: null,
      safeQuote: null,
    });
  });

  it('rounds sub-cent shortfalls up to $0.01, names multi-bill dangers, and avoids promising safety when already short', () => {
    const subCent = impactLine(
      baseImpact({
        status: 'danger',
        billsInDanger: [
          { id: 'r1', name: 'Rent', amount: '100', dueDays: 1, shortfallBefore: '10', shortfallAfter: '0.004', beforeLiquidation: true },
          { id: 'r2', name: 'Power', amount: '50', dueDays: 2, shortfallBefore: '0', shortfallAfter: '50', beforeLiquidation: true },
        ],
        tradesInDanger: [
          {
            market: 'ETH-PERP',
            side: 'long',
            liqBefore: '2500',
            liqAfter: '3000',
            roomBefore: '0.16',
            roomAfter: '0',
            reasons: ['liquidated_now'],
          },
        ],
        smallestCut: { is: 'skip_order', maxSafeSize: '0', minCutBase: '1', minCutQuote: '90000', belowMinOrder: false },
      }),
      { base: 'BTC', price: '90000', hasContext: true },
    );
    expect(subCent?.sentence).toContain('Rent (tomorrow) and 1 more bill $0.01 short');
    expect(subCent?.sentence).toContain('Skip this order to avoid making it worse.');
  });

  it('shows known danger even when another check is unknown, and labels overdue bills honestly', () => {
    const out = impactLine(
      baseImpact({
        status: 'danger',
        unknownReasons: ['Trading withdrawable cash is unknown.'],
        tradesInDanger: [
          {
            market: 'ETH-PERP',
            side: 'long',
            liqBefore: '2500',
            liqAfter: '3000',
            roomBefore: '0.16',
            roomAfter: '0',
            reasons: ['liquidated_now'],
          },
        ],
        smallestCut: { is: 'unknown', maxSafeSize: null, minCutBase: null, minCutQuote: null, belowMinOrder: false },
      }),
      { base: 'BTC', price: '90000', hasContext: true },
    );
    expect(out?.warn).toBe(true);
    expect(out?.sentence).toBe('Liquidates ETH now. Other checks unavailable right now.');
    expect(out?.cutLabel).toBeNull();

    const overdue = impactLine(
      baseImpact({
        status: 'danger',
        billsInDanger: [
          { id: 'r', name: 'Rent', amount: '2000', dueDays: -2, shortfallBefore: '0', shortfallAfter: '500', beforeLiquidation: true },
        ],
        smallestCut: { is: 'skip_order', maxSafeSize: '0', minCutBase: '1', minCutQuote: '90000', belowMinOrder: false },
      }),
      { base: 'BTC', price: '90000', hasContext: true },
    );
    expect(overdue?.sentence).toContain('Rent (overdue)');
    expect(overdue?.sentence).toContain('Skip this order to keep it safe.');
  });
});
