import type { ReactNode } from 'react';
import { ReviewHost } from '../../../actions/review/host';
import { reviewReady, TEST_ACCOUNT, testPositionRef } from '../../../actions/review/review.testkit';
import { TestResourceProvider, type ResourceOverride } from '../../../shared/resource';
import { TestWalletProvider } from '../../protocol';
import * as sessionModule from '../../session';
import { TestRiskProvider, type RiskOverride } from '../risk/daily-loss-source';
import type { VenueApi, VenuePosition } from '../venue-api';
import { VenueReadContext, type SharedRead, type VenueReadOverride } from './shared-read';
import { VenueActionsContext, VenueOwnerContext, type VenueActionsOverride } from './VenueKit';
import { VenueApiContext } from './venue-words';

type TestReadFn = ((load: never, key: never) => unknown) | (() => unknown);

const EMPTY_RISK: RiskOverride = {
  dailyLoss: { status: 'empty' },
  coolDown: { status: 'empty' },
  tradeLimit: { status: 'empty' },
};

export type TestVenueAccountReads = {
  balances?: SharedRead<unknown>;
  openOrders?: SharedRead<unknown>;
  fills?: SharedRead<unknown>;
  positions?: SharedRead<unknown>;
  approval?: SharedRead<unknown>;
};

export type TestVenueProps = {
  owner?: string | null;
  api?: unknown;
  actions?: VenueActionsOverride | Record<string, unknown>;
  read?: TestReadFn;
  account?: TestVenueAccountReads;
  risk?: RiskOverride | boolean;
  resource?: ResourceOverride | boolean;
  wallet?: Record<string, unknown>;
  children: ReactNode;
};

const EMPTY_READ: SharedRead<never> = { data: null, failure: null, reload: () => undefined };
const PENDING_METHOD = () => new Promise(() => undefined);

const ASKED_AT = '2026-12-13T00:00:00.000Z';

const reviewedByPreview =
  ({ preview }: VenueApi): VenueApi['review'] =>
  async ({ owner, target, order }, wait) => {
    const heard = await preview(owner, order, wait);
    return heard.ok ? { ok: true, data: reviewReady({ target, order, preview: heard.data }) } : heard;
  };

const addressed =
  (positions: readonly VenuePosition[]): VenueApi['positionRefs'] =>
  async () => ({
    ok: true,
    data: {
      state: 'ready',
      account: TEST_ACCOUNT,
      asOf: ASKED_AT,
      positions: positions.map(({ symbol, side, size }) => ({ ref: testPositionRef('test-venue', symbol, side), symbol, side, size })),
    },
  });

function withPendingFallback(api: unknown, positions: readonly VenuePosition[]): VenueApi {
  if (!api || typeof api !== 'object') return api as VenueApi;
  return new Proxy(api as VenueApi, {
    get(target, prop, receiver) {
      const value = Reflect.get(target, prop, receiver);
      if (value !== undefined) return value;
      if (prop === 'review' && target.preview !== undefined) return reviewedByPreview(target);
      if (prop === 'positionRefs') return addressed(positions);
      if (typeof prop === 'string' && prop !== 'then') return PENDING_METHOD;
      return undefined;
    },
  });
}

const heldIn = (account: TestVenueAccountReads | undefined): readonly VenuePosition[] => {
  const read = account?.positions?.data as { value?: VenuePosition[] } | null | undefined;
  return read?.value ?? [];
};

export function TestVenueProvider({ owner, api, actions, read, account, risk, resource, wallet, children }: TestVenueProps) {
  let tree = children;
  if (read !== undefined || account !== undefined) {
    const fn: VenueReadOverride = (load, key) => {
      if (account && key) {
        if (key.startsWith('b:') && account.balances) return account.balances;
        if (key.startsWith('o:') && account.openOrders) return account.openOrders;
        if (key.startsWith('f:') && account.fills) return account.fills;
        if (key.startsWith('p:') && account.positions) return account.positions;
        if (key.startsWith('a:') && account.approval) return account.approval;
      }
      if (read) return (read as (load: unknown, key: string | null) => SharedRead<unknown>)(load, key);
      return EMPTY_READ;
    };
    tree = <VenueReadContext.Provider value={fn}>{tree}</VenueReadContext.Provider>;
  }
  if (actions !== undefined) {
    tree = <VenueActionsContext.Provider value={actions as VenueActionsOverride}>{tree}</VenueActionsContext.Provider>;
  }
  if (api !== undefined) {
    tree = <VenueApiContext.Provider value={withPendingFallback(api, heldIn(account))}>{tree}</VenueApiContext.Provider>;
  }
  if (owner !== undefined) {
    tree = <VenueOwnerContext.Provider value={owner}>{tree}</VenueOwnerContext.Provider>;
  }
  if (risk) {
    tree = <TestRiskProvider value={risk === true ? EMPTY_RISK : { ...EMPTY_RISK, ...risk }}>{tree}</TestRiskProvider>;
  }
  if (resource) {
    tree = <TestResourceProvider value={resource === true ? undefined : resource}>{tree}</TestResourceProvider>;
  }
  if (wallet !== undefined) {
    tree = <TestWalletProvider value={wallet}>{tree}</TestWalletProvider>;
  }
  let Fallback: typeof sessionModule.FallbackSessionProvider | undefined;
  try {
    Fallback = sessionModule.FallbackSessionProvider;
  } catch {
    Fallback = undefined;
  }
  if (typeof Fallback === 'function') {
    tree = <Fallback>{tree}</Fallback>;
  }
  return <ReviewHost>{tree}</ReviewHost>;
}
