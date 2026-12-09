// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { draftSchema, previewSchema } from '../../trade-api';
import { BuyReview } from './BuyReview';
import { afterFee, afterQuoteFee, aboutValue, costRows, feeUsd, limitFor, protectedTotal, spreadOf } from './cost';
import { formatGet } from './cost-format';
import { fmtUsd } from './deps';

// Each of cost.ts's helpers, as the modules that import it see it, counted: what BuyReview asks for is on record.
vi.mock('./cost', async (original) => {
  const real = await original<typeof import('./cost')>();
  return Object.fromEntries(Object.entries(real).map(([name, value]) => [name, typeof value === 'function' ? vi.fn(value) : value]));
});

describe('feeUsd (#10702: every fee in dollars as well as its own unit)', () => {
  it('a fee in a dollar coin is that many dollars', () => {
    expect(feeUsd('0.04915925', 'USDT', 'BTC', 'USDT', '64683.23')).toBe('0.04915925');
    expect(feeUsd('0.1', 'USDC', 'BTC', 'USDC', null)).toBe('0.1');
  });
  it("a fee in the coin is counted at the order's price, rounded up", () => {
    // 0.00000154 BTC at 64,871.11 = 0.0999015094
    expect(feeUsd('0.00000154', 'BTC', 'BTC', 'USDT', '64871.11')).toBe('0.0999015094');
  });
  it('is unknown without a price, for another asset, or with no fee', () => {
    expect(feeUsd('0.00000154', 'BTC', 'BTC', 'USDT', null)).toBeNull();
    expect(feeUsd('1', 'IFC', 'BTC', 'USDT', '65000')).toBeNull();
    expect(feeUsd('0.001', 'ETH', 'ETH', 'BTC', '0.05')).toBeNull();
    expect(feeUsd(null, 'USDT', 'BTC', 'USDT', '65000')).toBeNull();
    expect(feeUsd('0.1', null, 'BTC', 'USDT', '65000')).toBeNull();
  });
});

describe('spreadOf', () => {
  it('is the ask less the bid, and its share of the middle price', () => {
    // The walk: 64,683.23 and 64,871.11 are 187.88 apart, 0.2900...% of the middle 64,777.17
    const spread = spreadOf('64683.23', '64871.11');
    expect(spread).toMatchObject({ bid: '64683.23', ask: '64871.11', width: '187.88' });
    expect(spread!.ratio.startsWith('0.0029')).toBe(true);
    expect(spreadOf('100', '100')).toMatchObject({ width: '0', ratio: '0' });
  });
  it('is unknown with either side missing, or an ask below the bid', () => {
    expect(spreadOf(null, '1')).toBeNull();
    expect(spreadOf('1', null)).toBeNull();
    expect(spreadOf('2', '1')).toBeNull();
    expect(spreadOf('0', '1')).toBeNull();
  });
});

describe('limitFor (the card and the review dialog share one worst case)', () => {
  // Every shape BuyReview draws differently: buy or sell, market (a protection price) or limit (none), a sizing price or
  // none, a known fee or none, and the changed, error and busy notes. Each takes its figures from costRows alone.
  const market = {
    symbol: 'BTC/USDT',
    base: 'BTC',
    quote: 'USDT',
    orderable: true,
    tickSize: '0.01',
    lotSize: '0.00001',
    minAmount: null,
    listedAt: null,
  };
  type Shape = {
    name: string;
    side: 'buy' | 'sell';
    type: 'market' | 'limit';
    price: string | null;
    protectionPrice: string | null;
    fee: { estimatedFee: string | null; feeAsset: string | null };
    changed?: boolean;
    message?: string | null;
    busy?: boolean;
  };
  const shapes: Shape[] = [
    {
      name: 'a market buy',
      side: 'buy',
      type: 'market',
      price: '65000',
      protectionPrice: '65325.001',
      fee: { estimatedFee: '0.065', feeAsset: 'USDT' },
    },
    {
      name: 'a market buy, fee in the coin, price moved',
      side: 'buy',
      type: 'market',
      price: '65000',
      protectionPrice: '65325.001',
      fee: { estimatedFee: '0.000001', feeAsset: 'BTC' },
      changed: true,
    },
    {
      name: 'a market buy with no sizing price',
      side: 'buy',
      type: 'market',
      price: null,
      protectionPrice: '65325.001',
      fee: { estimatedFee: '0.065', feeAsset: 'USDT' },
    },
    {
      name: 'a market buy with the fee unknown',
      side: 'buy',
      type: 'market',
      price: '65000',
      protectionPrice: '65325.001',
      fee: { estimatedFee: null, feeAsset: null },
      message: 'TEST refusal',
    },
    {
      name: 'a limit buy',
      side: 'buy',
      type: 'limit',
      price: '64000',
      protectionPrice: null,
      fee: { estimatedFee: '0.000001', feeAsset: 'BTC' },
      busy: true,
    },
    {
      name: 'a market sell',
      side: 'sell',
      type: 'market',
      price: '65000',
      protectionPrice: '64674.999',
      fee: { estimatedFee: '0.065', feeAsset: 'USDT' },
    },
    {
      name: 'a market sell with no sizing price',
      side: 'sell',
      type: 'market',
      price: null,
      protectionPrice: '64674.999',
      fee: { estimatedFee: '0.065', feeAsset: 'USDT' },
      changed: true,
    },
    {
      name: 'a market sell with the fee unknown',
      side: 'sell',
      type: 'market',
      price: '65000',
      protectionPrice: '64674.999',
      fee: { estimatedFee: null, feeAsset: null },
      busy: true,
    },
    {
      name: 'a limit sell',
      side: 'sell',
      type: 'limit',
      price: '66000',
      protectionPrice: null,
      fee: { estimatedFee: '0.065', feeAsset: 'USDT' },
      message: 'TEST refusal',
    },
  ];
  const bare = { aboutValue, afterFee, afterQuoteFee, limitFor, protectedTotal };
  const shown = (id: string) => document.querySelector(`[data-testid="${id}"]`)?.textContent ?? null;

  /** Draws the dialog and reads what it shows; the spies count only the dialog's own calls. */
  async function draw(review: Parameters<typeof BuyReview>[0]['review'], notes: Pick<Shape, 'message' | 'busy'> = {}) {
    for (const helper of [costRows, ...Object.values(bare)]) vi.mocked(helper).mockClear();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () =>
        root.render(
          createElement(BuyReview, {
            review,
            market,
            busy: notes.busy ?? false,
            message: notes.message ?? null,
            onCancel: () => undefined,
            onConfirm: () => undefined,
          }),
        ),
      );
      const seen = {
        pay: shown('review-pay'),
        get: shown('review-get'),
        limit: shown('review-limit'),
        bid: shown('review-bid'),
        ask: shown('review-ask'),
        spread: shown('review-spread'),
        fee: shown('review-fee'),
        feeUsd: shown('review-fee-usd'),
      };
      const called = Object.entries(bare).flatMap(([name, helper]) => (vi.mocked(helper).mock.calls.length ? [name] : []));
      return { seen, costRowsCalls: vi.mocked(costRows).mock.calls.length, called };
    } finally {
      await act(async () => root.unmount());
      host.remove();
      vi.unstubAllGlobals();
    }
  }

  it.each(shapes.map((shape) => [shape.name, shape] as const))(
    'BuyReview.tsx takes its figures from costRows and never from the bare helpers: %s',
    async (_name, shape) => {
      const preview = previewSchema.parse({
        symbol: 'BTC/USDT',
        side: shape.side,
        type: shape.type,
        amount: '0.001',
        price: shape.type === 'limit' ? shape.price : null,
        timeInForce: shape.type === 'limit' ? 'GTC' : 'IOC',
        holdAsset: shape.side === 'buy' ? 'USDT' : 'BTC',
        holdAmount: shape.side === 'buy' ? '65.4' : '0.001',
        protectionPrice: shape.protectionPrice,
        ...shape.fee,
        feeBps: 10,
        feeRole: 'taker',
        orderable: true,
        refusals: [],
      });
      const draft = draftSchema.parse({
        symbol: 'BTC/USDT',
        side: shape.side,
        type: shape.type,
        amount: '0.001',
        ...(shape.type === 'limit' ? { price: shape.price } : {}),
        timeInForce: shape.type === 'limit' ? 'GTC' : 'IOC',
        postOnly: false,
        clientOrderId: 'TEST-1',
      });
      const { seen, costRowsCalls, called } = await draw(
        { draft, preview, price: shape.price, bid: null, ask: null, changed: shape.changed ?? false },
        shape,
      );
      expect(costRowsCalls, 'the dialog reads costRows').toBeGreaterThan(0);
      expect(called, 'bare helpers the dialog called').toEqual([]);
      const rows = costRows({ side: shape.side, base: '0.001', price: shape.price, baseAsset: 'BTC', quoteAsset: 'USDT', preview });
      expect(seen.limit).toBe(rows.limit == null ? '—' : fmtUsd(rows.limit));
      expect(seen.get).toBe(formatGet(rows.get, 'BTC', 5, (_key, p) => `${p.amount} ${p.coin} after the fee`) ?? '—');
      if (shape.side === 'buy') expect(seen.pay).toBe(rows.estimated == null ? '—' : fmtUsd(rows.estimated));
    },
  );

  it('shows the best bid, the best ask, the spread, and the fee in dollars beside its own unit (#10702)', async () => {
    const preview = previewSchema.parse({
      symbol: 'BTC/USDT',
      side: 'buy',
      type: 'market',
      amount: '0.00153846',
      price: null,
      timeInForce: 'IOC',
      holdAsset: 'USDT',
      holdAmount: '100.41',
      protectionPrice: '65195.47',
      estimatedFee: '0.00000154',
      feeAsset: 'BTC',
      feeBps: 10,
      feeRole: 'taker',
      orderable: true,
      refusals: [],
    });
    const draft = draftSchema.parse({
      symbol: 'BTC/USDT',
      side: 'buy',
      type: 'market',
      amount: '0.00153846',
      timeInForce: 'IOC',
      postOnly: false,
      clientOrderId: 'TEST-1',
    });
    const { seen } = await draw({ draft, preview, price: '64871.11', bid: '64683.23', ask: '64871.11', changed: false });
    expect(seen).toMatchObject({
      bid: '$64,683.23',
      ask: '$64,871.11',
      spread: '$187.88 (0.290%)',
      fee: '0.00000154 BTC',
      feeUsd: ' (about $0.0999)',
    });
    // Unknown sides read as a dash, never a guessed spread.
    const blank = await draw({ draft, preview, price: '64871.11', bid: null, ask: '64871.11', changed: false });
    expect(blank.seen).toMatchObject({ bid: '—', ask: '$64,871.11', spread: '—' });
  });
});
