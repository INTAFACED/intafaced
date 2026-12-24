import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import { fillChainFrom, openingOf } from './position-net.js';

const val = parseAmount;
const permute = <T>(a: readonly T[]): T[][] =>
  a.length === 0 ? [[]] : a.flatMap((x, i) => permute(a.filter((_, k) => k !== i)).map((p) => [x, ...p]));

describe('openingOf with fills that share a time (#16302)', () => {
  for (const direction of ['long', 'short'] as const) {
    const leg = (grows: boolean, before: string, size: string, fee: string, time = 2000) => ({
      side: (grows === (direction === 'long') ? 'buy' : 'sell') as 'buy' | 'sell',
      positionBefore: val(direction === 'long' || before === '0' ? before : `-${before}`),
      amount: val(size),
      venueFee: val(fee),
      builderFee: val('0'),
      filledAt: new Date(time),
    });
    const position = { side: direction, size: val('0.5') };
    const opened = leg(true, '0', '0.25', '0.10', 1000);

    // Catches: losing the open trade's costs when the same size occurs twice. Only one ordering reaches the final size.
    it(`${direction}: uses a repeated position only where the complete path is unique`, () => {
      const out = leg(true, '1', '0.5', '0.01');
      const back = leg(false, '1.5', '0.5', '0.02');
      const last = leg(false, '1', '0.5', '0.03');
      const path = [out, back, last];
      for (const rows of permute(path)) expect(fillChainFrom(out.positionBefore, rows)).toEqual(path);
      // A second round trip could have come first or last.
      expect(fillChainFrom(out.positionBefore, [...path, leg(true, '0.5', '0.5', '0.04')])).toBeNull();
    });

    // Catches: a split close and split reopen at one moment walked in row order, which names the old trade or charges its fees.
    it(`${direction}: a split close and split reopen at one moment open the new trade, in every row order`, () => {
      const moment = [
        leg(false, '0.25', '0.09', '0.09'),
        leg(false, '0.16', '0.16', '0.16'),
        leg(true, '0', '0.2', '0.2'),
        leg(true, '0.2', '0.30', '0.30'),
      ];
      for (const rows of permute(moment)) {
        const found = openingOf(position, [opened, ...rows]);
        expect([found?.fees, found?.openedAt?.getTime()]).toEqual([val('0.5'), 2000]);
      }
    });

    // Catches: a part close then a full close at one moment, in row order, leaving a position that is gone.
    it(`${direction}: closing to flat in two fills at one moment is flat in either row order`, () => {
      const first = leg(true, '0', '0.0098', '0.01', 1000);
      for (const rows of permute([leg(false, '0.0089', '0.0089', '0.001'), leg(false, '0.0098', '0.0009', '0.0001')])) {
        expect(openingOf({ side: direction, size: val('0') }, [first, ...rows])).toEqual({ fees: val('0'), openedAt: null });
      }
    });

    // Catches: an order invented for buys and sells at one moment that the venue gave no position for.
    it(`${direction}: a close and reopen at one moment with no position before either is not known`, () => {
      const moment = [leg(false, '0.25', '0.25', '0.25'), leg(true, '0', '0.5', '0.5')].map(({ positionBefore: _p, ...f }) => f);
      for (const rows of permute(moment)) expect(openingOf(position, [opened, ...rows])).toBeNull();
    });

    // Catches: one order's fills at one moment with no position before them read as not known; their order cannot change the trade.
    it(`${direction}: one side's fills at one moment with no position before them still count`, () => {
      const moment = [leg(true, '0.25', '0.1', '0.04'), leg(true, '0.35', '0.15', '0.06')].map(({ positionBefore: _p, ...f }) => f);
      for (const rows of permute(moment)) {
        expect(openingOf(position, [opened, ...rows])).toEqual({ fees: val('0.2'), openedAt: new Date(1000) });
      }
    });
  }
});
