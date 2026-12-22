import { describe, expect, it } from 'vitest';
import { parseAmount } from '../../../../shared/money';
import type { ConvertQuote } from '../../venue-convert-api';
import { fillOf, outlayOf, type FillInput } from './fill';

const pair = {
  symbol: 'BTC-USDC',
  base: 'BTC',
  quote: 'USDC',
  maxPerConvert: null,
  minOrderNotional: null,
  lotSize: '0.0001',
  tickSize: '0.1',
};
const at = '2026-12-22T00:00:00.000Z';

function quoteOf(side: 'buy' | 'sell', parts: Pick<ConvertQuote, 'maxCost' | 'fill' | 'venueFee' | 'builderFee'>): ConvertQuote {
  return {
    quoteId: 'quote-1',
    venueId: 'venue',
    test: true,
    owner: '0xowner',
    market: 'BTC-USDC',
    side,
    from: side === 'buy' ? 'USDC' : 'BTC',
    to: side === 'buy' ? 'BTC' : 'USDC',
    spend: '100',
    size: '0.0016',
    bestPrice: { price: '58000', asOf: at },
    limitPrice: '58290',
    slippageBps: 50,
    held: false,
    freshUntil: at,
    createdAt: at,
    cashLeg: null,
    ...parts,
  };
}

function input(over: Partial<FillInput>): FillInput {
  return {
    ready: true,
    pair,
    spend: parseAmount('100'),
    resting: false,
    target: '',
    partner: null,
    from: 'USDC',
    to: 'BTC',
    side: 'buy',
    quote: null,
    ...over,
  };
}

const same = (value: string | null | undefined, expected: string) =>
  expect(value === null || value === undefined ? null : parseAmount(value)).toBe(parseAmount(expected));

describe('what a conversion or a trade does to the account, before it is made', () => {
  // Catches: Convert's buy simulation counting the fee as bought coin, or the cash leaving as anything but the most it can cost.
  it('a priced buy gets the coin after the fee and costs at most the quoted maximum', () => {
    const quote = quoteOf('buy', {
      maxCost: '99.9',
      fill: { known: true, amount: '0.0016', averagePrice: '58000' },
      venueFee: { known: true, asset: 'BTC', amount: '0.00000064' },
      builderFee: { kind: 'none', reason: 'buy' },
    });
    const fill = fillOf(input({ quote }));
    same(fill?.units, '0.00159936');
    same(fill?.change, '99.9');
  });

  // Catches: a sell's cash arriving before both fees are taken off.
  it('a priced sell gives up the coins and brings in the cash after both fees', () => {
    const quote = quoteOf('sell', {
      maxCost: '0',
      fill: { known: true, amount: '0.2', averagePrice: '58000' },
      venueFee: { known: true, asset: 'USDC', amount: '4.64' },
      builderFee: { kind: 'quote_asset', bps: '5', amount: { known: true, value: '5.8' } },
    });
    const fill = fillOf(input({ quote, side: 'sell', from: 'BTC', to: 'USDC', spend: parseAmount('0.2') }));
    same(fill?.units, '0.2');
    same(fill?.change, '11589.56');
  });

  // Catches: a limit conversion figured at the live price, or for more coin than whole lots allow.
  it('a limit conversion is figured at the target rate, in whole lots', () => {
    const fill = fillOf(input({ resting: true, target: '30000' }));
    same(fill?.units, '0.0033');
    same(fill?.change, '99');
    const sell = fillOf(input({ resting: true, target: '60000', side: 'sell', from: 'BTC', to: 'USDC', spend: parseAmount('0.5') }));
    same(sell?.units, '0.5');
    same(sell?.change, '30000');
  });

  // Catches: the ticket saying a 100 USDC budget is spent when whole lots spend at most 94.64, or a remainder on a sell or a linked cash leg.
  it('says what a priced trade spends at most and what stays unspent, from the quote the review shows', () => {
    const parts: Pick<ConvertQuote, 'fill' | 'venueFee' | 'builderFee'> = {
      fill: { known: true, amount: '0.0016', averagePrice: '58852.9' },
      venueFee: { known: true, asset: 'BTC', amount: '0.00000064' },
      builderFee: { kind: 'none', reason: 'buy' },
    };
    const buy = outlayOf(quoteOf('buy', { maxCost: '94.64', ...parts }));
    expect(buy?.asset).toBe('USDC');
    same(buy?.most, '94.64');
    same(buy?.stays, '5.36');
    expect(outlayOf(quoteOf('buy', { maxCost: '100', ...parts }))?.stays).toBeNull();
    const sell = outlayOf({ ...quoteOf('sell', { maxCost: '0.0016', ...parts }), spend: '0.0016' });
    expect(sell?.asset).toBe('BTC');
    expect(sell?.stays).toBeNull();
    const linked = quoteOf('buy', { maxCost: '21.4', ...parts });
    expect(
      outlayOf({
        ...linked,
        from: 'EUR',
        spend: '20',
        cashLeg: { cash: 'EUR', coin: 'USDC', rate: '1.08', coinSpend: '21.6', label: 'Bank', test: true },
      }),
    ).toBeNull();
  });

  // Catches: a figure shown after the trade when a fee, the quote or the target is not known.
  it('says nothing about after the trade when a fee, the quote or the target is unknown', () => {
    const unknownFee = quoteOf('buy', {
      maxCost: '99.9',
      fill: { known: true, amount: '0.0016', averagePrice: '58000' },
      venueFee: { known: false },
      builderFee: { kind: 'none', reason: 'buy' },
    });
    expect(fillOf(input({ quote: unknownFee }))).toBeNull();
    expect(fillOf(input({ quote: null }))).toBeNull();
    expect(fillOf(input({ resting: true, target: '' }))).toBeNull();
    expect(fillOf(input({ ready: false, resting: true, target: '30000' }))).toBeNull();
  });
});
