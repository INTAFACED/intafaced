import { useState } from 'react';
import type { ApiClient, ApiResult } from '../../shared/api';
import { useResource } from '../../shared/resource';
import { Button } from '@intafaced/ui/lit';
import { FailureBox, LoadingLine } from '../../shared/record/record-parts';
import { useApi } from '../session';
import { studioCopy } from './studio-copy';

export const STRATEGY_PAGE = 20;

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type Page<T> = { strategies: T[]; nextCursor: string | null };
export type StrategyPageRead<T> = (
  api: ApiClient,
  input: { limit: number; cursor?: string },
  signal?: AbortSignal,
) => Promise<ApiResult<Page<T>>>;

export function useStrategyPages<T>(name: string, read: StrategyPageRead<T>, reloadKey: string) {
  const api = useApi();
  const first = useResource((signal) => read(api, { limit: STRATEGY_PAGE }, signal), `quant-${name}:${reloadKey}`);
  const [later, setLater] = useState<{ rows: T[]; cursor: string | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failed | null>(null);
  const answer: unknown =
    first.resource.status === 'ready' ? first.resource.data : first.resource.status === 'failed' ? first.resource.failure : 'loading';
  const [firstSeen, setFirstSeen] = useState(answer);
  if (answer !== firstSeen) {
    setFirstSeen(answer);
    setLater(null);
    setFailure(null);
  }
  async function more(cursor: string) {
    setBusy(true);
    setFailure(null);
    const res = await read(api, { limit: STRATEGY_PAGE, cursor });
    setBusy(false);
    if (res.ok) setLater((prev) => ({ rows: [...(prev?.rows ?? []), ...res.data.strategies], cursor: res.data.nextCursor }));
    else setFailure(res);
  }
  const rowsOf = (data: Page<T>) => ({
    rows: [...data.strategies, ...(later?.rows ?? [])],
    cursor: later ? later.cursor : data.nextCursor,
  });
  return { first, rowsOf, busy, failure, more };
}

export function MorePages(props: { cursor: string | null; busy: boolean; failure: Failed | null; more: (cursor: string) => void }) {
  const { t } = studioCopy.useCopy();
  const { cursor } = props;
  return (
    <>
      {props.busy && <LoadingLine />}
      {props.failure && <FailureBox result={props.failure} retry={() => cursor && props.more(cursor)} />}
      {cursor && !props.busy && (
        <Button tone="secondary" onClick={() => props.more(cursor)}>
          {t('showMore')}
        </Button>
      )}
    </>
  );
}
