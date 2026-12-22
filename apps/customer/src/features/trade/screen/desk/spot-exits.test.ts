import { describe, expect, it } from 'vitest';
import type { OrderIntent } from '../../venue-api';
import { NO_EXIT, type ExitEntry } from '../futures/ticket-draft';
import { engineOrder, spotExits } from './spot-exits';

const at = (text: string): ExitEntry => ({ unit: 'price', text });
const asked = (
  takeProfit: string,
  stopLoss: string,
  over: { dearestFill?: string | null; tif?: Parameters<typeof spotExits>[0]['tif'] } = {},
) =>
  spotExits({
    entries: { take_profit: takeProfit ? at(takeProfit) : NO_EXIT, stop_loss: stopLoss ? at(stopLoss) : NO_EXIT },
    raw: { take_profit: takeProfit, stop_loss: stopLoss },
    basis: { side: 'buy', entry: '5', size: '3', entryFeeBps: null, exitFeeBps: null, stepAt: () => '0.01' },
    dearestFill: '5.05',
    tif: 'GTC',
    ...over,
  });
const why = (read: ReturnType<typeof spotExits>) => Object.values(read.problems).map((problem) => problem.why);

describe('take profit and stop loss on a spot buy', () => {
  // Catches: a take profit under the most a market buy can pay, which would sell the coins at a loss; both prices are valid decimals.
  it('a take profit must clear the dearest price the buy can fill at, not only the best ask', () => {
    expect(why(asked('5.03', ''))).toEqual(['wrong_side']);
    expect(asked('5.06', '').exits).toEqual({ takeProfit: '5.06', stopLoss: null });
  });

  // Catches: exits the engine cannot hold being dropped in silence, so a person buys with no stop they asked for.
  it('whatever was typed and cannot be placed is a named problem, never a buy without it', () => {
    expect(asked('', '').asked).toBe(false);
    for (const [read, reason] of [
      [asked('', '4.5'), 'needs_take_profit'],
      [asked('6', '5.5'), 'wrong_side'],
      [asked('6', '4.555'), 'off_step'],
      [asked('6', '', { tif: 'ALO' }), 'needs_resting'],
      [asked('6', '', { dearestFill: null }), 'no_entry'],
    ] as const) {
      expect(read).toMatchObject({ asked: true, exits: null });
      expect(why(read)).toEqual([reason]);
    }
  });

  // Catches: the take profit sent as the trigger or the entry sent as the close; every field is the same decimal string type.
  it('both exits go as one bracket and a take profit alone as a linked close, each price in its own field', () => {
    const order = {
      kind: 'place_order',
      symbol: 'PURR-USDC',
      side: 'buy',
      type: 'limit',
      price: '5',
      amount: '3',
      timeInForce: 'GTC',
      clientOrderKey: 'trade.venue:test:1',
    } as OrderIntent;
    const bracket = engineOrder(order, '0xowner', { exits: { takeProfit: '6', stopLoss: '4' } });
    expect(bracket).toMatchObject({
      kind: 'bracket',
      side: 'buy',
      quantity: '3',
      entryPrice: '5',
      takeProfitPrice: '6',
      triggerPrice: '4',
    });
    const close = engineOrder({ ...order, timeInForce: 'IOC' }, '0xowner', { exits: { takeProfit: '6', stopLoss: null } });
    expect(close).toMatchObject({ kind: 'oto', entryTif: 'IOC', entryPrice: '5', closePrice: '6' });
    expect(close).not.toHaveProperty('triggerPrice');
  });
});
