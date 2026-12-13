import type { ReactNode } from 'react';
import { TestWalletProvider } from '../../protocol';
import * as sessionModule from '../../session';
import type { VenueApi } from '../venue-api';
import { VenueReadContext, type SharedRead, type VenueReadOverride } from './shared-read';
import { VenueActionsContext, VenueOwnerContext, type VenueActionsOverride } from './VenueKit';
import { VenueApiContext } from './venue-words';

type TestReadFn = ((load: never, key: never) => unknown) | (() => unknown);

export type TestVenueProps = {
  owner?: string | null;
  api?: unknown;
  actions?: VenueActionsOverride | Record<string, unknown>;
  read?: TestReadFn;
  wallet?: Record<string, unknown>;
  children: ReactNode;
};

export function TestVenueProvider({ owner, api, actions, read, wallet, children }: TestVenueProps) {
  let tree = children;
  if (read !== undefined) {
    const fn: VenueReadOverride = (load, key) => (read as (load: unknown, key: string | null) => SharedRead<unknown>)(load, key);
    tree = <VenueReadContext.Provider value={fn}>{tree}</VenueReadContext.Provider>;
  }
  if (actions !== undefined) {
    tree = <VenueActionsContext.Provider value={actions as VenueActionsOverride}>{tree}</VenueActionsContext.Provider>;
  }
  if (api !== undefined) {
    tree = <VenueApiContext.Provider value={api as VenueApi}>{tree}</VenueApiContext.Provider>;
  }
  if (owner !== undefined) {
    tree = <VenueOwnerContext.Provider value={owner}>{tree}</VenueOwnerContext.Provider>;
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
  return <>{tree}</>;
}
