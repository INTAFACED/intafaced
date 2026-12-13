import { useMemo, type ReactNode } from 'react';
import { useApi } from '../../session';
import { useResource } from '../../../shared/resource';
import type { ApiResult } from '../../../shared/api';
import { EmptyState } from '../volt/parts';
import { isServiceNotConnected } from '../blockers';
import { createProtocolApi } from '../api';
import type { ChainRef } from '../NetworkPanels';
import type { ExplorerTranslate } from './copy';

type Failure = Extract<ApiResult<unknown>, { ok: false }>;

export function refusalWords(failure: Failure, t: ExplorerTranslate): string {
  if (isServiceNotConnected(failure.code)) return t('reasonIndexerNotConnected');
  if (failure.code === 'edge.upstream_unavailable') return t('reasonIndexerNoAnswer');
  if (failure.code === 'indexer.state_unavailable') return t('reasonStateGone');
  if (failure.code === 'indexer.chain_unreachable') return t('reasonNodeNoAnswer');
  return failure.message;
}

export const short = (hex: string) => `${hex.slice(0, 10)}…${hex.slice(-6)}`;

export function NoteRow({ span, children }: { span: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={span}>{children}</td>
    </tr>
  );
}
export function BlockerNote({ title, action }: { title: string; action?: ReactNode }) {
  return (
    <div role="status" data-blocker="indexer">
      <EmptyState title={title} />
      {action}
    </div>
  );
}

export function useChainRef(key: string): ChainRef {
  const transport = useApi();
  const protocol = useMemo(() => createProtocolApi(transport), [transport]);
  const chain = useResource((signal) => protocol.chainStatus(signal), `${key}:chain`);
  const { resource } = chain;
  if (resource.status === 'ready') return { status: 'ready', chainId: resource.data.configuredChainId };
  if (resource.status === 'failed') return { status: 'failed', failure: resource.failure, reload: chain.reload };
  return { status: 'loading' };
}
