import { describe, expect, it } from 'vitest';
import type { VenueFill } from '../../../features/trade/plain';
import type { Market, Quote } from '../../plug.ts';
import type { Line } from '../../plug/lines.ts';
import { cell } from '../cell.ts';
import { ago, fill } from '../money/month.testkit.ts';
import { chooseLine, createSoldLine, isUrgentNotice, URGENCY_ORDER } from './index.ts';

const HOUR = 1 / 24;
const NOW = ago(0);
const partial = <T>(some: Partial<T>): T => some as T;
const market = (id: string, base: string, step: string): Market => partial<Market>({ id, base, priceStep: () => step });
const MARKETS = [market('BTC-PERP', 'BTC', '1'), market('SOL-PERP', 'SOL', '0.01'), market('HYPE-USDC', 'HYPE', '0.001')];

/** One part of what a stop sold, `hours` ago. */
const part = (id: string, amount: string, price: string, more: Partial<VenueFill> = {}, hours = 1): VenueFill => ({
  ...fill('BTC-PERP', 'sell', amount, price, hours * HOUR, null, '1'),
  fillId: id,
  venueClientOrderId: '0xstop',
  positionBefore: amount,
  origin: 'stop',
  ...more,
});
const quoteAt = (mark: string): Quote => partial<Quote>({ mark });

/** What the app says for these fills at this price. `asked`: the markets whose price it read. */
function told(fills: readonly VenueFill[], mark: string | null, is: 'known' | 'old' = 'known') {
  const asked: string[] = [];
  const price = cell<Quote>(mark === null ? { is: 'loading' } : { is, value: quoteAt(mark), at: NOW });
  const line = createSoldLine({
    fills: () => ({ value: fills, at: NOW }),
    quote: (one) => {
      asked.push(one);
      return price;
    },
    markets: cell<readonly Market[]>({ is: 'known', value: MARKETS, at: NOW }),
    now: () => NOW,
  });
  const read = (): Line | null => {
    const now = line.read();
    if (now.is !== 'known') throw new Error('it is always known');
    return now.value;
  };
  return { asked, price, read, words: () => read()?.words ?? null };
}
const says = (fills: readonly VenueFill[], mark: string | null, is?: 'known' | 'old'): string | null => told(fills, mark, is).words();

describe('what a stop sold', () => {
  // Catches: an amount for one coin, or for another size than the person's own.
  it('says where it sold and how much lower the price is now for exactly that size, to the cent', () => {
    // 1.5 BTC at $49,000 are $73,500, and at $48,840 they are $73,260.
    expect(says([part('a', '1.5', '49000')], '48840')).toBe(
      'Your auto-sell sold at $49,000. The price is now $240.00 lower for your 1.5 BTC.',
    );
    const line = told([part('a', '1.5', '49000')], '48840').read();
    expect(line).toMatchObject({ moment: 'sold', button: 'OK', press: { open: 'dismiss' }, stake: '240', market: 'BTC-PERP' });
    expect(line?.words).not.toMatch(/saved|stop\b/i);

    // Several prices: every part counts at its own. 1 at $49,000 and 0.5 at $48,970 are $73,485, $225 more than now.
    const parts = [part('a', '1', '49000', { positionBefore: '1.5' }), part('b', '0.5', '48970')];
    expect(says(parts, '48840')).toBe('Your auto-sell sold at $48,990 on average. The price is now $225.00 lower for your 1.5 BTC.');
    // Never more than it is: 0.37 SOL from $60.4449 to $60.4 is $0.016613.
    const sol = { symbol: 'SOL-PERP' };
    expect(says([part('a', '0.37', '60.4449', sol)], '60.4')).toBe(
      'Your auto-sell sold at $60.44. The price is now $0.01 lower for your 0.37 SOL.',
    );
    // A coin that was sold.
    const hype = part('a', '1200.5', '68.717', { symbol: 'HYPE-USDC', positionBefore: undefined });
    expect(says([hype], '68')).toBe('Your auto-sell sold at $68.717. The price is now $860.75 lower for your 1,200.5 HYPE.');
  });

  // Catches: the sentence at a price that is higher or the same, or at one that nobody is sure of.
  it('says nothing unless the price is lower at this very moment', () => {
    const fills = [part('a', '1.5', '49000')];
    for (const mark of ['49000', '49000.1', '52000', '48999.999', null]) expect(says(fills, mark)).toBeNull();
    expect(says(fills, '48840', 'old')).toBeNull();

    const live = told(fills, '48840');
    expect(live.words()).toContain('$240.00 lower');
    live.price.set({ is: 'known', value: quoteAt('48800'), at: NOW });
    expect(live.words()).toContain('$300.00 lower');
    live.price.set({ is: 'known', value: quoteAt('49010'), at: NOW });
    expect(live.words()).toBeNull();
  });

  // Catches: an older stop told because the newest one didn't sell above the price now, and one told after everybody has moved on.
  it('tells the newest stop only, for twelve hours', () => {
    const older = part('a', '1', '52000', { venueClientOrderId: '0xolder' }, 5);
    const newest = part('b', '1', '48000');
    expect(says([older], '48500')).toContain('$3,500.00 lower');
    expect(says([older, newest], '48500')).toBeNull();
    expect(says([part('a', '1', '52000', {}, 11)], '48500')).toContain('$3,500.00 lower');
    expect(says([part('a', '1', '52000', {}, 12)], '48500')).toBeNull();
    // Sold in two parts around that hour: both count or none does, never the size of one.
    const parts = [part('a', '1', '52000', { positionBefore: '3' }, 12.01), part('b', '2', '52000', {}, 11.99)];
    expect(says(parts, '48500')).toContain('$10,500.00 lower for your 3 BTC');
  });

  // Catches: a trade that was closed by hand, at its target or by the exchange, a short, or half a trade told as one that the stop sold.
  it('says nothing about what a stop didn’t end by selling, and asks for no price then', () => {
    for (const origin of ['user', 'take_profit', 'liquidation', 'adl', undefined] as const) {
      const one = told([part('a', '1', '52000', { origin })], '48500');
      expect(one.words()).toBeNull();
      expect(one.asked).toEqual([]);
    }
    expect(says([part('a', '1', '52000', { side: 'buy', positionBefore: '-1' })], '48500')).toBeNull();
    // A short that its auto-close ended since then is a later trade, and no later auto-sell.
    const short = part('b', '1', '48000', { side: 'buy', positionBefore: '-1', venueClientOrderId: '0xshort' });
    expect(says([part('a', '1', '52000', {}, 5), short], '48500')).toContain('$3,500.00 lower');
    // A stop that opens a short sells too, and closes nothing.
    expect(says([part('a', '1', '52000', { positionBefore: '0' })], '48500')).toBeNull();
    expect(says([part('a', '1', '52000', { positionBefore: '3' })], '48500')).toBeNull();
    expect(says([part('a', '1', '52000', { positionBefore: undefined })], '48500')).toBeNull();
  });

  // Catches: it taking the place of anything that asks somebody to do something, or reaching a phone at night.
  it('stands behind everything else the app has to say, and is never sent to anybody', () => {
    const line = told([part('a', '1.5', '49000')], '40000').read();
    if (!line) throw new Error('it speaks');
    expect(URGENCY_ORDER.at(-1)).toBe('told');
    for (const moment of ['start', 'before', 'open', 'day', 'loss', 'win', 'leave'] as const) {
      const other: Line = { id: `z:${moment}`, moment, words: 'TEST', button: null, press: null, stake: '0.01', until: null };
      expect(chooseLine([line, other], NOW)).toBe(other);
    }
    expect(chooseLine([line, null], NOW)).toBe(line);
    expect(isUrgentNotice(line)).toBe(false);
  });
});
