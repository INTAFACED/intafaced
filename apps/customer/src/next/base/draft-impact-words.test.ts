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
      parts: [{ text: 'Other trades and bills can’t be checked right now.' }],
      warn: false,
      cutLabel: null,
      safeBase: null,
      safeQuote: null,
    });
  });

  it('writes one short sentence for a bill with only the missing amount highlighted in red', () => {
    const out = impactLine(
      baseImpact({
        status: 'danger',
        billsInDanger: [
          {
            id: 'rent',
            name: 'Rent on the 1st',
            amount: '8000',
            dueDays: 4,
            shortfallBefore: '0',
            shortfallAfter: '3667.48',
            beforeLiquidation: true,
          },
        ],
        smallestCut: {
          is: 'cut',
          maxSafeSize: '0.02656',
          minCutBase: '0.07409',
          minCutQuote: '3661.26',
          belowMinOrder: false,
        },
      }),
      { base: 'BTC', price: '49441.27', sizeStep: '0.00001' },
    );
    expect(out?.warn).toBe(true);
    expect(out?.sentence).toBe('Leaves $3,667.48 too little for Rent on the 1st.');
    expect(out?.parts).toEqual([
      { text: 'Leaves ' },
      { text: '$3,667.48', red: true },
      { text: ' too little for Rent on the 1st.' },
    ]);
    expect(out?.cutLabel).toBe('Cut to $1,313.17');
    expect(out?.safeBase).toBe('0.02656');
    expect(out?.safeQuote).toBe('1313.17');
  });

  it('writes one short sentence for another trade in danger, including near liquidation and sub-dollar coins', () => {
    const near = impactLine(
      baseImpact({
        status: 'danger',
        tradesInDanger: [
          {
            market: 'SOL-PERP',
            side: 'long',
            liqBefore: '45.10',
            liqAfter: '58.2',
            roomBefore: '0.26',
            roomAfter: '0.048',
            reasons: ['near_liquidation'],
          },
        ],
        smallestCut: { is: 'cut', maxSafeSize: '0.5', minCutBase: '0.5', minCutQuote: '25000', belowMinOrder: false },
      }),
      { base: 'BTC', price: '50000' },
    );
    expect(near?.sentence).toBe('Moves the liquidation of your SOL long to 58.20, 4.8% away.');
    expect(near?.parts).toEqual([
      { text: 'Moves the liquidation of your SOL long to ' },
      { text: '58.20, 4.8% away', red: true },
      { text: '.' },
    ]);
    expect(near?.cutLabel).toBe('Cut to $25,000');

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
    expect(cheap?.sentence).toBe('Moves the liquidation of your PUMP long to 0.0031, past your stop.');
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
      parts: [{ text: 'Other trades and bills can’t be checked right now: the exchange’s margin rules aren’t loaded yet.' }],
      warn: false,
      cutLabel: null,
      safeBase: null,
      safeQuote: null,
    });
  });

  it('rounds sub-cent shortfalls up to $0.01, names multi-bill dangers, and combines trade + bill cleanly', () => {
    const subCent = impactLine(
      baseImpact({
        status: 'danger',
        billsInDanger: [
          {
            id: 'rent',
            name: 'Rent',
            amount: '2000',
            dueDays: 0,
            shortfallBefore: '10',
            shortfallAfter: '0.004',
            beforeLiquidation: true,
          },
          {
            id: 'tax',
            name: 'Tax',
            amount: '500',
            dueDays: 10,
            shortfallBefore: '0',
            shortfallAfter: '500',
            beforeLiquidation: true,
          },
        ],
        smallestCut: { is: 'skip_order', maxSafeSize: '0', minCutBase: '1', minCutQuote: '90000', belowMinOrder: true },
      }),
      { base: 'BTC', price: '90000' },
    );
    expect(subCent?.sentence).toBe('Leaves $0.01 too little for Rent and 1 more bill. Skip this order.');
    expect(subCent?.cutLabel).toBeNull();

    const both = impactLine(
      baseImpact({
        status: 'danger',
        tradesInDanger: [
          {
            market: 'ETH-PERP',
            side: 'short',
            liqBefore: '2800',
            liqAfter: '2450.5',
            roomBefore: '0.2',
            roomAfter: '0.06',
            reasons: ['stop_invalidated'],
          },
        ],
        billsInDanger: [
          {
            id: 'rent',
            name: 'Rent on the 1st',
            amount: '2000',
            dueDays: 3,
            shortfallBefore: '0',
            shortfallAfter: '450',
            beforeLiquidation: true,
          },
        ],
        smallestCut: { is: 'cut', maxSafeSize: '0.4', minCutBase: '0.6', minCutQuote: '30000', belowMinOrder: false },
      }),
      { base: 'BTC', price: '50000' },
    );
    expect(both?.sentence).toBe('Moves the liquidation of your ETH short to 2,450.50 and leaves $450.00 too little for Rent on the 1st.');
    expect(both?.cutLabel).toBe('Cut to $20,000');
  });
});
