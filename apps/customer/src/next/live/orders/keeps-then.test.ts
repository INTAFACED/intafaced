/** An order that sets another leverage first, in a market where the person's own orders wait: those keep another amount from then on. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Draft, Outcome, Reviewed } from '../../plug';
import { add, compare, dec, str, sub } from './amounts';
import type { Orders } from './engine';
import { exchange, type Exchange } from './exchange.testkit';

const [SOL, ETH] = ['SOL-PERP', 'ETH-PERP'] as const;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-13T00:00:00.000Z'), shouldAdvanceTime: true, advanceTimeDelta: 200 });
  return () => vi.useRealTimers();
});

async function running<T>(job: Promise<T>): Promise<T> {
  let done = false;
  const mark = () => void (done = true);
  job.then(mark, mark);
  while (!done) await vi.advanceTimersByTimeAsync(100);
  return job;
}
async function reviewed(tab: Orders, draft: Draft): Promise<Reviewed> {
  const made = await running(tab.review(draft));
  if ('refused' in made) throw new Error(`${made.refused}: ${made.words}`);
  return made;
}
async function sent(tab: Orders, made: Reviewed): Promise<Outcome> {
  const answer = await running(tab.send(made));
  await vi.advanceTimersByTimeAsync(1_000);
  return answer;
}
type Open = Extract<Draft, { do: 'open' }>;
const waits = (amount: string, over: Partial<Open> = {}): Open => ({
  do: 'open',
  market: SOL,
  side: 'long',
  size: { in: 'base', amount },
  kind: 'limit',
  price: '90',
  stop: 'none',
  target: 'none',
  ...over,
});
const most = (leverage: string, over: Partial<Open> = {}) => waits('0', { size: { in: 'free', amount: '1' }, leverage, ...over });
const ladder = (leverage: string): Draft => ({
  do: 'ladder',
  market: SOL,
  side: 'long',
  size: { in: 'free', amount: '1' },
  from: '90',
  to: '80',
  count: 3,
  stop: 'none',
  target: 'none',
  leverage,
});
/** 100,000 in all. A purchase of 500 at 90 waits at 5x, and keeps 9,000. */
async function waiting(): Promise<{ x: Exchange; tab: Orders }> {
  const x = exchange();
  x.state.counts = true;
  const tab = x.tab();
  expect(await sent(tab, await reviewed(tab, waits('500')))).toMatchObject({ result: 'accepted' });
  expect([x.aside(), x.free()]).toEqual(['9000', '91000']);
  return { x, tab };
}
const other: Draft = {
  do: 'open',
  market: ETH,
  side: 'long',
  size: { in: 'base', amount: '1' },
  kind: 'market',
  stop: '2900',
  target: 'none',
};

describe('orders that wait keep another amount once the leverage of their market changes', () => {
  // Catches: Max that the exchange declines after the leverage already went through, so what waited holds five times the money (seen on the beta, 27 Dec 2026).
  it.each([
    ['one order, lower', most('1'), '36,000.00 USDC more'],
    ['one order, higher', most('10'), '4,500.00 USDC less'],
    ['one that sells, lower', most('2', { side: 'short', price: '110' }), '13,500.00 USDC more'],
    ['a ladder, lower', ladder('1'), '36,000.00 USDC more'],
    ['a ladder, higher', ladder('10'), '4,500.00 USDC less'],
  ])('the most that fits is taken, and leaves what the review said: %s', async (_, draft, then) => {
    const { x, tab } = await waiting();
    // Something open elsewhere changes nothing about it.
    await sent(tab, await reviewed(tab, other));
    const free = x.free();
    const made = await reviewed(tab, draft);
    const { before, after } = made.preview;
    expect(before.free).toBe(free);
    expect(await sent(tab, made)).toMatchObject({ result: 'accepted' });
    expect([after.free, after.marginUsed]).toEqual([x.free(), x.aside()]);
    expect(made.words).toContain(`Your resting SOL order then keeps ${then} aside.`);
    // What it takes itself stands apart from what waits, and together they are all that goes: a limit pays its fee once it fills.
    // Less what the exchange keeps already for the other side of the same market.
    const { margin, waits: more, shares } = made.preview;
    expect(str(sub(add(dec(margin)!, dec(more)!), dec(shares ?? '0')!))).toBe(str(sub(dec(before.free)!, dec(after.free)!)));
    expect(shares !== undefined).toBe(draft.do === 'open' && draft.side === 'short');
    // It is the most: beside its fee, less than one more step of each order is left.
    const spare = sub(dec(x.free())!, dec(made.preview.fee)!);
    expect([compare(spare, 0n) >= 0, compare(spare, dec('28')!) < 0]).toEqual([true, true]);
  });

  it('an amount that no longer fits is stopped before anything is sent, with exactly what is missing', async () => {
    const { x, tab } = await waiting();
    const submits = x.state.submits;
    // 700 at 90 is 63,000 and 15.75 in fees. Of the 91,000 free, what waits takes 36,000 more: 55,000 are left.
    expect(await running(tab.review(waits('700', { leverage: '1' })))).toEqual({
      refused: 'next.margin_short',
      words: 'You need 8,015.75 USDC more in your trading account for this size.',
    });
    expect(await running(tab.review(waits('700', { leverage: '5' })))).toMatchObject({ preview: { after: { free: '78400' } } });
    expect([x.state.submits, x.aside()]).toEqual([submits, '9000']);
  });

  it('what waits alone needs more than there is at that leverage: it says so, for an order, a ladder and the leverage alone', async () => {
    const { x, tab } = await waiting();
    expect(await sent(tab, await reviewed(tab, waits('800')))).toMatchObject({ result: 'accepted' });
    const submits = x.state.submits;
    // 1,300 at 90 keep 23,400 at 5x, and would keep 117,000 at 1x: 93,600 more, of 76,600 free.
    const words =
      'At 1x what already waits in SOL needs 17,000 USDC more than you have free. Cancel some of it first, or pick a higher leverage.';
    const alone: Draft = { do: 'leverage', market: SOL, leverage: '1', marginMode: 'cross' };
    for (const draft of [most('1'), waits('1', { leverage: '1' }), ladder('1'), alone])
      expect(await running(tab.review(draft))).toEqual({ refused: 'next.leverage_short', words });
    expect([x.state.submits, x.aside()]).toEqual([submits, '23400']);
  });

  // Catches: "Available" that says nothing over a leverage change that ties up 36,000 more.
  it.each([
    ['1', '55000', '45000', '36,000.00 USDC more'],
    ['10', '95500', '4500', '4,500.00 USDC less'],
  ])('the review of the leverage alone says what is free afterwards: %sx', async (leverage, free, aside, then) => {
    const { x, tab } = await waiting();
    const made = await reviewed(tab, { do: 'leverage', market: SOL, leverage, marginMode: 'cross' });
    expect(made.preview.after).toMatchObject({ free, marginUsed: aside });
    // Nothing is open, so all that changes is what waits: "Margin change" says it.
    expect([made.preview.margin, made.preview.waits]).toEqual(['0', str(sub(dec(aside)!, dec('9000')!))]);
    expect(made.words).toBe(`Set your leverage in SOL to ${leverage}x, cross margin. Your resting SOL order then keeps ${then} aside.`);
    expect(await sent(tab, made)).toMatchObject({ result: 'accepted' });
    expect([x.free(), x.aside()]).toEqual([free, aside]);
  });

  it('what waits changed since the review of a leverage: nothing is sent', async () => {
    const { x, tab } = await waiting();
    const made = await reviewed(tab, { do: 'leverage', market: SOL, leverage: '1', marginMode: 'cross' });
    x.place({ symbol: SOL, side: 'buy', price: '80', amount: '100', clientOrderKey: 'order:0xaa:elsewhere' });
    await vi.advanceTimersByTimeAsync(5_000);
    const submits = x.state.submits;
    expect(await sent(tab, made)).toMatchObject({ result: 'refused' });
    expect(x.state.submits).toBe(submits);
  });
});
