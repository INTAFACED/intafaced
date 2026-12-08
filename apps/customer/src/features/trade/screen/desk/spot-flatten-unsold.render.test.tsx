// @vitest-environment happy-dom
// Flatten on the spot desk's Assets tab: the market sells only whole lots, so 0.2504 BTC on a lot of 0.001 is a
// sell of 0.25 and 0.0004 left. The Flatten control and the review it opens both name the 0.0004 that stays unsold, and
// what is sold and what is left add up to the free balance exactly. TEST figures throughout.
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeskMarket } from './market';
import type { BookPick } from './OrderBook';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { preview, api } = vi.hoisted(() => {
  // TEST: the exchange takes every order asked of it; the order check and the review answer the same.
  const preview = vi.fn(async (draft: { symbol: string; side: 'buy' | 'sell'; type: string; amount: string }) => ({
    ok: true as const,
    data: {
      symbol: draft.symbol,
      side: draft.side,
      type: draft.type,
      amount: draft.amount,
      price: null,
      timeInForce: 'GTC',
      holdAsset: 'BTC',
      holdAmount: draft.amount,
      protectionPrice: '59000',
      estimatedFee: '0.01',
      feeAsset: 'USDT',
      feeBps: 10,
      feeRole: 'taker',
      orderable: true,
      refusals: [],
    },
  }));
  const down = async () => ({ ok: false, reason: 'unreachable', status: 503, code: 'TEST.down', message: 'TEST down' });
  return {
    preview,
    api: new Proxy({} as Record<string, unknown>, {
      get: (_, name) => (name === 'preview' ? preview : name === 'then' ? undefined : down),
    }),
  };
});
const loading = { status: 'loading' } as const;
vi.mock('../../../session/session', () => ({ useSession: () => ({ userId: 'TEST-user', api: {} }) }));
vi.mock('./data', async (original) => ({
  ...(await original<typeof import('./data')>()),
  useDeskApi: () => api,
  useOpenOrders: () => ({ status: 'ready', data: [], asOf: 0 }),
  useClosedOrders: () => loading,
  useMyFees: () => loading,
  useFeeToken: () => loading,
  useRefreshPrivate: () => () => undefined,
}));
vi.mock('../../../../data/hooks', async (original) => ({
  ...(await original<typeof import('../../../../data/hooks')>()),
  useDataEnv: () => ({ poller: { recordExternalRequest: () => undefined } }),
}));
vi.mock('../../lead-mode', async (original) => ({
  ...(await original<typeof import('../../lead-mode')>()),
  useLeadMode: () => ({ isLead: false, instruments: [], regionBlocked: false, regionReason: null }),
}));
vi.mock('../../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

const { OrderPanel } = await import('./OrderForm');
const { BottomTabs } = await import('./BottomTabs');

/** TEST market: a lot of 0.001 BTC. */
const MARKET: DeskMarket = {
  symbol: 'BTC/USDT',
  base: 'BTC',
  quote: 'USDT',
  tickSize: '0.01',
  lotSize: '0.001',
  minAmount: '0.001',
  minCost: '5',
  open: true,
  state: 'OPEN',
};
const ready = <T,>(data: T) => ({ status: 'ready' as const, data, asOf: 0 });
const balancesOf = (free: string) => ready({ BTC: { free, used: '0', total: free }, USDT: { free: '0', used: '0', total: '0' } });

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  preview.mockClear();
  sessionStorage.clear();
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

/** The review sheet the click opens once the order check answers. */
async function reviewOpened() {
  await vi.waitFor(() => expect(document.querySelector('[role="alertdialog"]')).not.toBeNull());
}

describe('the Assets tab Flatten', () => {
  const tabs = (free: string, onFlatten = vi.fn()) => (
    <BottomTabs
      market={MARKET}
      markets={[MARKET]}
      openOrders={ready([])}
      fills={ready([])}
      balances={balancesOf(free)}
      tab="assets"
      onTab={() => undefined}
      onFlatten={onFlatten}
      lastPrice={null}
    />
  );
  const flattenButton = () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Flatten');

  it('names what it sells and the part under one lot that stays unsold', async () => {
    const onFlatten = vi.fn();
    await act(async () => root.render(tabs('0.2504', onFlatten)));
    const label = flattenButton()?.getAttribute('aria-label') ?? '';
    expect(label).toContain('sell 0.25');
    expect(label).toContain('of the 0.2504 BTC');
    expect(label).toContain('0.0004 BTC, under one lot of 0.001, stays unsold');
    expect(label).not.toContain('sell all');
    await act(async () => flattenButton()!.click());
    expect(onFlatten).toHaveBeenCalledWith('0.2504');
  });
  it('says it sells all when the free balance is whole lots', async () => {
    await act(async () => root.render(tabs('0.25')));
    const label = flattenButton()?.getAttribute('aria-label') ?? '';
    expect(label).toContain('sell all 0.25 BTC');
    expect(label).not.toContain('unsold');
  });
  it('offers no Flatten when less than one lot is free', async () => {
    await act(async () => root.render(tabs('0.0004')));
    expect(flattenButton()).toBeUndefined();
  });
});

describe('the review Flatten opens', () => {
  const panel = (free: string, suggestion: BookPick | null) => (
    <OrderPanel
      market={MARKET}
      reference={{ bestBid: '60000', bestAsk: '60001' }}
      referenceFresh
      balances={balancesOf(free)}
      suggestion={suggestion}
      focusSide={null}
      onPlaced={() => undefined}
    />
  );
  const unsoldNote = () => document.querySelector('[data-testid="dk-review-unsold"]');

  it('reviews a market sell of the whole lots and names the part under one lot that stays unsold', async () => {
    await act(async () => root.render(panel('0.2504', { price: '', amount: '0.2504', flatten: true, nonce: 1 })));
    await reviewOpened();
    const reviewed = preview.mock.calls.at(-1)![0];
    expect(reviewed).toMatchObject({ side: 'sell', type: 'market', amount: '0.25' });
    expect(unsoldNote()?.textContent).toBe('0.0004 BTC stays unsold: it is less than one lot of 0.001 BTC, the least this market sells.');
  });
  it('names nothing unsold when the free balance is whole lots', async () => {
    await act(async () => root.render(panel('0.25', { price: '', amount: '0.25', flatten: true, nonce: 1 })));
    await reviewOpened();
    expect(preview.mock.calls.at(-1)![0]).toMatchObject({ side: 'sell', type: 'market', amount: '0.25' });
    expect(unsoldNote()).toBeNull();
  });
});
