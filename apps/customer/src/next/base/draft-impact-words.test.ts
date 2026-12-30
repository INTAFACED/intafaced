import { describe, expect, it } from 'vitest';
import type { DraftImpact } from '../plug.ts';
import { add, cmp, sub } from './dec.ts';
import { shownOpenSums, shownShort } from './dollars.ts';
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
    // A replay never works it out, so it doesn't promise a later answer.
    expect(impactLine(undefined, { base: 'BTC', sized: true, hasContext: true, never: true })?.sentence).toBe(
      'What it does to the other trades isn’t worked out in a replay.',
    );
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
    expect(out?.parts).toEqual([{ text: 'Leaves ' }, { text: '$3,667.48', red: true }, { text: ' too little for Rent on the 1st.' }]);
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

    // Catches: "8.4% away and 1 more trade.", which reads as if the distance were also that of a trade nobody names.
    const mine = { market: 'SOL-PERP', side: 'long', liqBefore: null, liqAfter: '58.2', roomBefore: null, roomAfter: '0.048' } as const;
    const two = impactLine(
      baseImpact({
        status: 'danger',
        tradesInDanger: [
          { ...mine, reasons: ['near_liquidation'] },
          { ...mine, market: 'ETH-PERP', reasons: ['near_liquidation'] },
        ],
      }),
      { base: 'BTC', price: '50000' },
    );
    expect(two?.sentence).toBe('Moves the liquidation of your SOL long to 58.20, 4.8% away, and puts 1 more trade in danger.');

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
    expect(subCent?.sentence).toBe('Leaves $0.01 too little for Rent, and 1 more bill falls short. Skip this order.');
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

  // Catches: "Leaves $4,500 too little for Rent ($4,500 due, $0.00 left)" for a rent of $2,500, because $2,000 of safe money came on top
  // (seen on the beta, intafaced#19106).
  it('names everybody the missing dollars belong to, so no other money is read as one bill', () => {
    const said = (rent: Partial<DraftImpact['billsInDanger'][number]>, more: Partial<DraftImpact> = {}, shown = {}) =>
      impactLine(
        baseImpact({
          status: 'danger',
          billsInDanger: [
            {
              id: 'rent',
              name: 'Rent',
              amount: '2500',
              dueDays: 3,
              cumulativeNeeded: '4500',
              availableAfter: '0',
              shortfallBefore: '0',
              shortfallAfter: '4500',
              beforeLiquidation: true,
              ...rent,
            },
          ],
          smallestCut: { is: 'cut', maxSafeSize: '0.1', minCutBase: '1', minCutQuote: '9', belowMinOrder: false },
          ...more,
        }),
        { base: 'BTC', price: '50000', ...shown },
      )?.sentence;
    expect(said({}, { reserve: '2000' })).toBe('Leaves $4,500 too little for Rent and safe money ($4,500 in all, $0.00 left).');
    expect(said({ availableAfter: '3800.5', shortfallAfter: '699.5' }, { reserve: '2000' })).toBe(
      'Leaves $699.50 too little for Rent and safe money ($4,500 in all, $3,800.50 left).',
    );
    // Money that is free and may not leave trading stands on the same page: "$1,971.31 free" beside "$0.00 left" would be two answers.
    const page = { availableAfter: '1971.31', exactAfterFree: '1971.31' };
    expect(said({}, { reserve: '2000', withdrawableAfter: '0' }, page)).toBe(
      'Leaves $4,500 too little for Rent and safe money ($4,500 in all, $0.00 can leave).',
    );
    expect(
      said({ availableAfter: '300', shortfallAfter: '4200' }, { reserve: '2000', withdrawableAfter: '0', outsideCash: '300' }, page),
    ).toBe('Leaves $4,200 too little for Rent and safe money ($4,500 in all, $300.00 can go to them).');
    // Another bill due before it, and both.
    expect(said({})).toBe('Leaves $4,500 too little for Rent and what else is due by then ($4,500 in all, $0.00 left).');
    expect(said({ cumulativeNeeded: '5000', shortfallAfter: '5000' }, { reserve: '2000' })).toBe(
      'Leaves $5,000 too little for Rent, what else is due by then and safe money ($5,000 in all, $0.00 left).',
    );
    // Rent alone keeps its own amount.
    expect(said({ cumulativeNeeded: '2500', shortfallAfter: '2500' })).toBe('Leaves $2,500 too little for Rent.');
  });

  // Catches: "Free to use $7,313.19" in the review and "Available $7,313.19" on the desk, where 7,313.1885 is there and the form says $7,313.18.
  it('never shows a cent as free that is not there, and what stands beside it still comes to the whole', () => {
    const before = { equity: '9535.4085', free: '7313.1885', marginUsed: '2222.22' };
    expect(shownShort(before)).toEqual({ equity: '9535.4', free: '7313.18', marginUsed: '2222.22' });
    expect(shownShort({ equity: null, free: null, marginUsed: '1.005' })).toEqual({ equity: null, free: null, marginUsed: '1.01' });
    // Set aside and free aren't all of it here, so each is told by itself.
    expect(shownShort({ equity: '100', free: '50.009', marginUsed: '20' })).toEqual({ equity: '100', free: '50', marginUsed: '20' });
    // A close, which has no margin of its own to take away from what is free.
    const closes = shownOpenSums({ before, after: { equity: '9535.4085', free: '7862.9285', marginUsed: '1672.48' } });
    expect(closes).toMatchObject({ freeAfter: '7862.92', marginUsedAfter: '1672.48', equityAfter: '9535.4' });
    // An order that waits: 7,313.18 less 100 of margin.
    const waits = shownOpenSums({
      margin: '100',
      fee: '0.05',
      before,
      after: { equity: '9535.4085', free: '7213.1885', marginUsed: '2322.22' },
    });
    expect(waits).toMatchObject({ freeAfter: '7213.18', marginUsedAfter: '2322.22', equityAfter: '9535.4' });
    expect(add(waits.freeAfter!, waits.marginUsedAfter!)).toBe(waits.equityAfter);
  });

  it('reconciles displayed cents for shownOpenSums and names funding, wallet cash, or withdrawal floor so every number adds up', () => {
    // Market ETH isolated 1x at ask 1573.6 (mark 1573.5, worst 1581.4): on Hyperliquid isolated the fee comes out of isolated margin,
    // so free drops by mark margin + spread (1492.56): Now $2,188.09 - $1,491.81 - $0.75 = $695.53 exact, Set aside +$1,491.72,
    // because the $0.09 paid above the mark is lost already.
    const sums = shownOpenSums({
      margin: '1499.9579',
      fee: '0.74997895',
      price: '1573.6',
      worst: '1581.4',
      before: { equity: '4146.18', free: '2188.09', marginUsed: '1958.09' },
      after: { equity: '4145.3388702', free: '695.5304', marginUsed: '3449.8084702' },
    });
    expect(sums).toEqual({
      margin: '1491.81',
      fee: '0.75',
      freeAfter: '695.53',
      equityAfter: '4145.34',
      marginUsedAfter: '3449.81',
      feeOnFill: false,
    });

    // Market cross short at 3x (worst < mark): never understates cost (1000 - 166.92 - 0.28 = 832.80, matching exchange 832.8085)
    const shortSums = shownOpenSums({
      margin: '165.76666666666666667',
      fee: '0.273515',
      price: '99.95',
      worst: '99.46',
      before: { equity: '1000', free: '1000', marginUsed: '0' },
      after: { equity: '999.4751375', free: '832.808470833333333333', marginUsed: '166.666666666666666667' },
    });
    expect(shortSums).toEqual({
      margin: '166.92',
      fee: '0.28',
      freeAfter: '832.8',
      equityAfter: '999.47',
      marginUsedAfter: '166.67',
      feeOnFill: false,
    });
    // Check Glass/Phone review identity on balanced cross open: Free after + Set aside after === All of it after
    expect(Number(shortSums.freeAfter) + Number(shortSums.marginUsedAfter)).toBeCloseTo(Number(shortSums.equityAfter), 6);

    // At 1x an order that waits keeps 1,900 more: that is a line of its own, never this order's margin (the beta, 27 December 2026).
    const beside = shownOpenSums({
      margin: '4838.16',
      waits: '1900',
      fee: '0.967632',
      price: '0.76',
      before: { equity: '10539.828314', free: '6739.828314', marginUsed: '1900' },
      after: { equity: '10539.828314', free: '1.668314', marginUsed: '8638.16' },
    });
    expect(beside).toEqual({
      margin: '4838.16',
      fee: '0.97',
      waits: '1900',
      freeAfter: '1.66',
      equityAfter: '10539.83',
      marginUsedAfter: '8638.16',
      feeOnFill: true,
    });
    // At the market, and with less kept than before: 1000 + 50 - 166.92 - 0.28 = 882.80.
    expect(
      shownOpenSums({
        margin: '165.76666666666666667',
        waits: '-50',
        fee: '0.273515',
        price: '99.95',
        worst: '99.46',
        before: { equity: '1100', free: '1000', marginUsed: '100' },
        after: { equity: '1099.4751375', free: '882.808470833333333333', marginUsed: '216.666666666666666667' },
      }),
    ).toMatchObject({ margin: '166.92', fee: '0.28', waits: '-50', freeAfter: '882.8', feeOnFill: false });

    // A sale beside a larger purchase: 4,400 of its margin is held already, so 500.005 less 100.005 leaves the account. Never more left than there is.
    expect(
      shownOpenSums({
        margin: '4500.005',
        shares: '4400.009',
        fee: '1',
        price: '110',
        before: { equity: '100000', free: '91000', marginUsed: '9000' },
        after: { equity: '100000', free: '90900.004', marginUsed: '9099.996' },
      }),
    ).toEqual({
      margin: '4500.01',
      shares: '4400',
      fee: '1',
      freeAfter: '90899.99',
      equityAfter: '100000',
      marginUsedAfter: '9100.01',
      feeOnFill: true,
    });

    // Partial mock preview without before/after must not throw
    expect(shownOpenSums({ margin: '10', fee: '0.1' })).toEqual({
      margin: null,
      fee: null,
      freeAfter: null,
      equityAfter: null,
      marginUsedAfter: null,
      feeOnFill: false,
    });

    // 1. Simple match (no funding, no wallet): $1,800 - $695.53 = $1,104.47
    const simple = impactLine(
      baseImpact({
        status: 'danger',
        withdrawableAfter: '695.5304',
        outsideCash: '0',
        billsInDanger: [
          {
            id: 'rent',
            name: 'Rent on the 1st',
            amount: '1800',
            dueDays: 4,
            cumulativeNeeded: '1800',
            availableAfter: '695.5304',
            shortfallBefore: '0',
            shortfallAfter: '1104.4696',
            beforeLiquidation: true,
          },
        ],
        smallestCut: { is: 'cut', maxSafeSize: '0.2466', minCutBase: '0.7019', minCutQuote: '1109.98', belowMinOrder: false },
      }),
      { base: 'ETH', price: '1581.4', sizeStep: '0.0001', availableAfter: '695.53', exactAfterFree: '695.5304' },
    );
    expect(simple?.sentence).toBe('Leaves $1,104.47 too little for Rent on the 1st.');

    // 2. Funding carry ($11.22 over 4d): $1,800 - $695.53 + $11.22 = $1,115.69
    const withFunding = impactLine(
      baseImpact({
        status: 'danger',
        withdrawableAfter: '695.5304',
        outsideCash: '0',
        billsInDanger: [
          {
            id: 'rent',
            name: 'Rent on the 1st',
            amount: '1800',
            dueDays: 4,
            cumulativeNeeded: '1800',
            availableAfter: '684.3104',
            shortfallBefore: '0',
            shortfallAfter: '1115.6896',
            beforeLiquidation: true,
          },
        ],
        smallestCut: { is: 'cut', maxSafeSize: '0.2375', minCutBase: '0.711', minCutQuote: '1124.38', belowMinOrder: false },
      }),
      { base: 'ETH', price: '1581.4', sizeStep: '0.0001', availableAfter: '695.53', exactAfterFree: '695.5304' },
    );
    expect(withFunding?.sentence).toBe('Leaves $1,115.69 too little for Rent on the 1st (after $11.22 funding).');

    // 3. Wallet cash ($200): $1,800 - $695.53 - $200 = $904.47
    const withWallet = impactLine(
      baseImpact({
        status: 'danger',
        withdrawableAfter: '695.5304',
        outsideCash: '200',
        billsInDanger: [
          {
            id: 'rent',
            name: 'Rent on the 1st',
            amount: '1800',
            dueDays: 4,
            cumulativeNeeded: '1800',
            availableAfter: '895.5304',
            shortfallBefore: '0',
            shortfallAfter: '904.4696',
            beforeLiquidation: true,
          },
        ],
        smallestCut: { is: 'cut', maxSafeSize: '0.3', minCutBase: '0.6', minCutQuote: '900', belowMinOrder: false },
      }),
      { base: 'ETH', price: '1581.4', sizeStep: '0.0001', availableAfter: '695.53', exactAfterFree: '695.5304' },
    );
    expect(withWallet?.sentence).toBe('Leaves $904.47 too little for Rent on the 1st (with $200.00 in wallet).');

    // 4. Cross withdrawal floor leaves only $500 withdrawable vs $695.53 free: $1,800 - $500 = $1,300
    const withFloor = impactLine(
      baseImpact({
        status: 'danger',
        withdrawableAfter: '500',
        outsideCash: '0',
        billsInDanger: [
          {
            id: 'rent',
            name: 'Rent on the 1st',
            amount: '1800',
            dueDays: 0,
            cumulativeNeeded: '1800',
            availableAfter: '500',
            shortfallBefore: '0',
            shortfallAfter: '1300',
            beforeLiquidation: true,
          },
        ],
        smallestCut: { is: 'cut', maxSafeSize: '0.2', minCutBase: '0.7', minCutQuote: '1100', belowMinOrder: false },
      }),
      { base: 'ETH', price: '1581.4', sizeStep: '0.0001', availableAfter: '695.53', exactAfterFree: '695.5304' },
    );
    expect(withFloor?.sentence).toBe('Leaves $1,300 too little for Rent on the 1st ($500.00 can leave).');
  });
});

// Catches: an unused fraction of a cent shown as a reserve on an empty trading account (#20107).
it('keeps all free money rounded down and a zero reserve at zero, including after a close', () => {
  const after = { equity: '5972.2785', free: '5972.2785', marginUsed: '0.000' };
  expect(shownShort(after)).toEqual({ equity: '5972.27', free: '5972.27', marginUsed: '0' });
  const waiting = { ...after, free: '5971.2785', marginUsed: '1' };
  expect(shownOpenSums({ before: after, after: waiting, margin: '1', fee: '0.01' })).toMatchObject({
    equityAfter: '5972.27',
    freeAfter: '5971.27',
    marginUsedAfter: '1',
  });
  expect(shownOpenSums({ before: waiting, after })).toMatchObject({
    equityAfter: '5972.27',
    freeAfter: '5972.27',
    marginUsedAfter: '0',
  });
});

// Catches: "Trading account now $4,248.52, after $4,248.53" and "Set aside $100.01" for a coin that waits at a price with $100.00 kept aside for it.
describe('an account whose free money ends in a part of a cent', () => {
  const free = '4248.528349';
  const has = (aside: string) => ({ equity: free, free: sub(free, aside), marginUsed: aside });
  const now = { equity: '4248.52', free: '4248.52', marginUsed: '0' };

  it('stays the same when a coin order only sets money aside, and says the cents that are kept', () => {
    expect(shownShort(has('0'))).toEqual(now);
    const review = { before: has('0'), after: has('100'), margin: null, fee: '0.04' };
    expect(shownOpenSums(review)).toMatchObject({ equityAfter: '4248.52', freeAfter: '4148.52', marginUsedAfter: '100' });
    // The next review starts where this one ended, and cancelling the order leads back to it.
    expect(shownShort(has('100'))).toEqual({ equity: '4248.52', free: '4148.52', marginUsed: '100' });
    expect(shownOpenSums({ before: has('100'), after: has('0') })).toMatchObject({
      equityAfter: '4248.52',
      freeAfter: '4248.52',
      marginUsedAfter: '0',
    });
    // Its sentence rounds what is kept up: "$100.01 is kept aside".
    expect(shownOpenSums({ ...review, after: has('100.007') })).toMatchObject({
      equityAfter: '4248.52',
      freeAfter: '4148.51',
      marginUsedAfter: '100.01',
    });
    // All of it, to the last part of a cent: never less than nothing left.
    expect(shownOpenSums({ ...review, after: has('4248.525') })).toMatchObject({
      equityAfter: '4248.52',
      freeAfter: '0',
      marginUsedAfter: '4248.52',
    });
  });

  it('keeps a figure that doesn’t change as it stands there now, where a coin is bought or sold at once', () => {
    for (const aside of ['0', '100', '100.007']) {
      const before = has(aside);
      for (const left of [sub(before.free, '50'), add(before.free, '50')])
        expect(shownOpenSums({ before, after: { equity: null, free: left, marginUsed: aside } })).toMatchObject({
          equityAfter: null,
          marginUsedAfter: shownShort(before).marginUsed,
        });
    }
  });

  it('never raises the account by a futures order, waiting or at once', () => {
    for (const part of ['0', '0.001', '0.004', '0.005', '0.008349', '0.009999'])
      for (const aside of ['0', '100', '100.004', '100.007'])
        for (const margin of ['50', '50.004', '50.006'])
          for (const fee of ['0.0001', '0.003', '0.02']) {
            const equity = add('4248.52', part);
            const before = { equity, free: sub(equity, aside), marginUsed: aside };
            const holds = { free: sub(before.free, margin), marginUsed: add(aside, margin) };
            const waits = shownOpenSums({ before, after: { equity, ...holds }, margin, fee });
            const goes = shownOpenSums({
              before,
              after: { ...holds, equity: sub(equity, fee), free: sub(holds.free, fee) },
              margin,
              fee,
              price: '100',
              worst: '100',
            });
            const was = shownShort(before);
            expect(waits.equityAfter).toBe(was.equity);
            expect(cmp(goes.equityAfter!, was.equity!)).toBeLessThanOrEqual(0);
            for (const { freeAfter, marginUsedAfter, equityAfter } of [waits, goes]) {
              expect(add(freeAfter!, marginUsedAfter!)).toBe(equityAfter);
              expect(cmp(freeAfter!, holds.free)).toBeLessThanOrEqual(0);
            }
            // Where free and set aside aren't known afterwards, the total doesn't rise either.
            const unknown = shownOpenSums({ before, after: { equity: sub(equity, fee), free: null, marginUsed: null }, margin, fee });
            expect(cmp(unknown.equityAfter!, was.equity!)).toBeLessThanOrEqual(0);
          }
  });
});
