import { useCallback, useMemo } from 'react';
import { APP_CHAIN_ID, createExplorerApi, nativeCurrency, networkLabel, usePolled } from '../../protocol';
import { useApi } from '../../session';
import { authoredRefusal, type ApiResult } from '../../../shared/api';
import { walletLines, type SourceLine } from './activity-sources';

/** `unlisted`: the explorer answered that it doesn't read this network, so what moved there is not known. */
export interface TransfersOn {
  chainId: number;
  name: string;
  state: 'reading' | 'unread' | 'unlisted' | 'read';
  height: number | null;
  /** The network's own coin when part of what a contract moved of it could not be read, so its lines may be incomplete. */
  partly: string | null;
  /** Set when only these coins were looked for, and only since then. */
  only: { coins: string; since: string } | null;
  lines: SourceLine[];
}

const NO_LINES: SourceLine[] = [];

export async function answered<T>(call: Promise<ApiResult<T>>, signal: AbortSignal): Promise<ApiResult<T>> {
  try {
    return await call;
  } catch (error) {
    if (signal.aborted) throw error;
    return authoredRefusal('unreachable', { key: 'gatewayUnreachable' });
  }
}

function useTransfersOn(owner: string | null, chainId: number, asked: boolean, everyMs: number) {
  const transport = useApi();
  const explorer = useMemo(() => createExplorerApi(transport), [transport]);
  const { data, failure, reload } = usePolled(
    async (signal) => (owner && asked ? answered(explorer.addressTxs(chainId, owner, signal), signal) : null),
    asked ? `activity:wallet:${chainId}:${owner ?? 'none'}` : 'activity:wallet:off',
    everyMs,
    'foreground',
  );
  const name = networkLabel(chainId).name;
  const on = useMemo<TransfersOn>(() => {
    if (!data) return { chainId, name, state: failure ? 'unread' : 'reading', height: null, partly: null, only: null, lines: NO_LINES };
    const coin = nativeCurrency(chainId) ?? { symbol: name, decimals: null };
    // External: for a network svc-indexer doesn't read it answers an empty page with no height, and not a refusal.
    return {
      chainId,
      name,
      state: data.asOfHeight === null ? 'unlisted' : 'read',
      height: data.asOfHeight,
      // Where the network's own coin wasn't looked for, `only` already says so.
      partly: data.asOfHeight === null || data.traced || data.coverage?.tokens.includes(coin.symbol) === false ? null : coin.symbol,
      only: data.coverage ? { coins: data.coverage.tokens.join(', '), since: new Date(data.coverage.since * 1000).toISOString() } : null,
      lines: walletLines(data.rows, name, coin),
    };
  }, [data, failure, chainId, name]);
  return { on, reload };
}

/** What moved in and out of a wallet, on the venue's network and on the app's own, the one Receive gives, when the two differ. */
export function useWalletTransfers(owner: string | null, chainId: number, everyMs: number) {
  const both = chainId !== APP_CHAIN_ID;
  const { on: here, reload: reloadHere } = useTransfersOn(owner, chainId, true, everyMs);
  const { on: app, reload: reloadApp } = useTransfersOn(owner, APP_CHAIN_ID, both, everyMs);
  const networks = useMemo(() => (both ? [here, app] : [here]), [both, here, app]);
  const lines = useMemo(() => networks.flatMap((network) => network.lines), [networks]);
  const reload = useCallback(() => {
    reloadHere();
    reloadApp();
  }, [reloadHere, reloadApp]);
  return { networks, lines, reload };
}

export const namesOf = (networks: readonly TransfersOn[], state: TransfersOn['state']): string[] =>
  networks.filter((network) => network.state === state).map((network) => network.name);

/** A network where only these coins were looked for, and only since then. */
export type Covered = { network: string } & Pick<TransfersOn, 'partly'> & NonNullable<TransfersOn['only']>;

export const coveredOn = (networks: readonly TransfersOn[]): Covered[] =>
  networks.flatMap(({ name, only, partly }) => (only ? [{ network: name, partly, ...only }] : []));
