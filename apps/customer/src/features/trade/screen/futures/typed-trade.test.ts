import { describe, expect, it } from 'vitest';
import { formatAmount, parseAmount } from '../../../../shared/money';
import type { VenueMarket } from '../../venue-api';
import { slippageLimit } from '../desk/venue-desk';
import { figuresOf, type TradeFacts, type TradeFigures, type TypedTrade } from './typed-trade';

const known = <T>(value: T) => ({ known: true, value }) as const;
const BTC = {
  symbol: 'BTC-PERP',
  kind: 'perpetual',
  tickSize: '1',
  priceSignificantFigures: 5,
  lotSize: '0.00001',
  minOrderNotional: '10',
  mark: known('45000'),
  makerFeeBps: known('1.5'),
  takerFeeBps: known('4.5'),
} as VenueMarket;
const market = (over: Partial<VenueMarket> = {}): VenueMarket => ({ ...BTC, ...over });
const facts = (over: Partial<TradeFacts> = {}, on: Partial<VenueMarket> = {}): TradeFacts => ({
  market: market(on),
  builderBps: '1',
  feesUnread: false,
  book: { bid: '44999', ask: '45000' },
  slippageCapBps: '50',
  margin: null,
  ...over,
});
const FIRST_LINE: TypedTrade = {
  side: 'buy',
  entry: null,
  size: { risk: '200' },
  stop: { unit: 'price', text: '44200' },
  target: { unit: 'r', text: '2' },
};
const works = (trade: TypedTrade, on = facts()): TradeFigures => {
  const got = figuresOf(trade, on);
  if (!got.ok) throw new Error(JSON.stringify(got));
  return got;
};

/** Written apart from the code under test: whole-number fractions, no rounding at all. Both sides are times 10^18 · 10^18 · 10^4 · 10^18. */
const E18 = 10n ** 18n;
function losesMoreThan(limit: string, size: string, from: string, stop: string, inBps: string, outBps: string): boolean {
  const [q, e, s, i, o] = [size, from, stop, inBps, outBps].map((one) => parseAmount(one)) as [bigint, bigint, bigint, bigint, bigint];
  const distance = e > s ? e - s : s - e;
  return q * (distance * 10_000n * E18 + e * i + s * o) > parseAmount(limit) * E18 * 10_000n * E18;
}

describe('a whole trade typed in one line', () => {
  it('sizes the first line from its risk, and its target makes twice what the stop loses, fees included', () => {
    const got = works(FIRST_LINE);
    expect(got.stop).toBe('44200');
    expect(losesMoreThan('200', got.size!, '45225', got.stop!, '5.5', '5.5')).toBe(false);
    expect(losesMoreThan('200', formatAmount(parseAmount(got.size!) + parseAmount('0.00001')), '45225', got.stop!, '5.5', '5.5')).toBe(
      true,
    );
    const lossAtFill = parseAmount(got.size!) * (parseAmount('800') + parseAmount('24.75') + parseAmount('24.31'));
    const made = parseAmount(got.makes!) * E18;
    expect(made >= 2n * lossAtFill).toBe(true);
    expect(made - 2n * lossAtFill < parseAmount(got.size!) * parseAmount('2')).toBe(true);
  });

  it('refuses a stop on the wrong side, or so close that fees take over 40% of the risk, and names one that works', () => {
    const on = (side: 'buy' | 'sell', text: string) => ({ ...FIRST_LINE, side, stop: { unit: 'price' as const, text }, target: null });
    for (const [side, text, reason] of [
      ['buy', '45900', 'stop_side'],
      ['sell', '44200', 'stop_side'],
      ['buy', '44950', 'stop_close'],
      ['sell', '45050', 'stop_close'],
    ] as const) {
      const got = figuresOf(on(side, text), facts());
      expect(got).toMatchObject({ ok: false, reason });
      const nearest = (got as { nearest: string }).nearest;
      expect(works(on(side, nearest)).stop).toBe(nearest);
      const closer = formatAmount(parseAmount(nearest) + parseAmount(side === 'buy' ? '1' : '-1'));
      expect(figuresOf(on(side, closer), facts())).toMatchObject({ ok: false, reason: 'stop_close' });
    }
  });

  it('says a price it has no figures for, and never guesses a fee', () => {
    expect(figuresOf(FIRST_LINE, facts({ book: null }))).toEqual({ ok: false, reason: 'no_price' });
    expect(figuresOf(FIRST_LINE, facts({ feesUnread: true }))).toEqual({ ok: false, reason: 'fees_unread' });
    expect(figuresOf(FIRST_LINE, facts({ builderBps: null }))).toEqual({ ok: false, reason: 'fees_unpublished' });
    expect(figuresOf({ ...FIRST_LINE, target: { unit: 'price', text: '44900' } }, facts())).toMatchObject({ reason: 'target_side' });
    expect(figuresOf({ ...FIRST_LINE, stop: { unit: 'price', text: '44200.5' } }, facts())).toMatchObject({ reason: 'off_step' });
    expect(figuresOf({ ...FIRST_LINE, size: { risk: '0.01' } }, facts())).toMatchObject({ reason: 'too_small' });
  });

  it('never loses more at the stop than the risk typed, over 600 random markets, prices, fees and stops', () => {
    let seed = 16_794;
    const next = () => {
      seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
      return seed / 2 ** 32;
    };
    const pick = <T>(from: readonly T[]): T => from[Math.floor(next() * from.length)]!;
    const seen = { sized: 0, close: 0, side: 0, small: 0 };
    for (let run = 0; run < 600; run++) {
      const [tick, lot, digits] = pick([
        ['1', '0.00001', 5],
        ['0.1', '0.0001', 5],
        ['0.0001', '1', 5],
        ['0.01', '0.01', null],
        ['0.000001', '100', 5],
      ] as const);
      const scale = { '1': 45_000, '0.1': 2_300, '0.0001': 0.3, '0.01': 180, '0.000001': 0.0123 }[tick];
      const places = tick.split('.')[1]?.length ?? 0;
      const step = (price: number) => Number(price.toPrecision(digits ?? 9)).toFixed(places);
      const ask = step(scale * (0.7 + next()));
      const bid = step(Number(ask) * (1 - next() * 0.001));
      const side = pick(['buy', 'sell'] as const);
      const away = pick([0.0004, 0.001, 0.003, 0.01, 0.05, 0.2]) * (0.2 + next()) * (next() < 0.1 ? -1 : 1);
      const entry = next() < 0.3 ? step(Number(ask) * (0.97 + next() * 0.06)) : null;
      const near = entry === null ? Number(side === 'buy' ? ask : bid) : Number(entry);
      const stop = step(side === 'buy' ? near * (1 - away) : near * (1 + away));
      const [maker, taker, builder] = [pick(['0', '1.5', '-0.2']), pick(['2.4', '4.5', '9']), pick(['0', '1', '5'])];
      const cap = pick(['10', '50', '100', '500']);
      const risk = (pick([5, 50, 200, 12_345]) * (0.5 + next())).toFixed(2);
      const on = facts(
        { builderBps: builder, book: { bid, ask }, slippageCapBps: cap },
        {
          tickSize: tick,
          lotSize: lot,
          priceSignificantFigures: digits,
          mark: known(ask),
          makerFeeBps: known(maker),
          takerFeeBps: known(taker),
          minOrderNotional: '10',
        },
      );
      const trade: TypedTrade = { side, entry, size: { risk }, stop: { unit: 'price', text: stop }, target: null };
      const got = figuresOf(trade, on);
      const story = JSON.stringify({ trade, tick, lot, ask, bid, maker, taker, builder, cap, got });
      if (got.ok) {
        seen.sized++;
        // The worst fill the order allows is its own limit: the price typed, or the bound that goes out with an order at market.
        const worst = entry ?? slippageLimit(side, { symbol: 'BTC-PERP', bid, ask }, cap, tick)!;
        const inBps = (Math.max(Number(maker), Number(taker)) + Number(builder)).toFixed(4);
        const outBps = (Number(taker) + Number(builder)).toFixed(4);
        expect(losesMoreThan(risk, got.size!, worst, stop, inBps, outBps), story).toBe(false);
        expect(parseAmount(got.loses!) <= parseAmount(risk), story).toBe(true);
      } else if (got.reason === 'stop_side' || got.reason === 'stop_close') {
        seen[got.reason === 'stop_side' ? 'side' : 'close']++;
        expect(got.nearest, story).not.toBeNull();
        const again = figuresOf({ ...trade, stop: { unit: 'price', text: got.nearest! } }, on);
        if (!again.ok) expect(again.reason, `${story} ${JSON.stringify(again)}`).toBe('too_small');
      } else {
        expect(got.reason, story).toBe('too_small');
        seen.small++;
      }
    }
    expect(seen.sized).toBeGreaterThan(250);
    expect(seen.close).toBeGreaterThan(50);
    expect(seen.side).toBeGreaterThan(20);
  });
});
