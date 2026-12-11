import { useCallback, useEffect, useRef, useState } from 'react';
import type { ApiResult } from './api';

/** One page of a cursor-paged list, as a service answers it: the items and the cursor for the next page, if any. */
export type Page<T> = { items: T[]; nextCursor: string | null };

type Failed = Extract<ApiResult<unknown>, { ok: false }>;

/** What a list view renders. `more` is the state of the "Load more" button, kept apart so a failed second page never hides the first. */
export type ListState<T> =
  | { status: 'loading' }
  | { status: 'failed'; failure: Failed }
  | { status: 'ready'; items: T[]; hasMore: boolean; more: 'idle' | 'loading' | Failed };

/**
 * A service's cursor-paged list kept on screen (garden/no-effect-in-product), as the pay portal's lists read it (B3):
 * newest first, one page at a time, appended in order. The cursor is opaque and is handed back exactly as received. A
 * new `key` (a filter changed) starts again from the first page; `reload(true)` reads it again quietly, keeping the rows
 * on screen and leaving them as they were if the read fails.
 */
export function useCursorList<T>(
  load: (cursor: string | undefined, signal: AbortSignal) => Promise<ApiResult<Page<T>>>,
  key: string,
  identity: (item: T) => string,
): { state: ListState<T>; loadMore: () => void; reload: (quietly?: boolean) => void } {
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<ListState<T>>({ status: 'loading' });
  const cursor = useRef<string | null>(null);
  const generation = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;
  const idRef = useRef(identity);
  idRef.current = identity;
  const silent = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    const mine = ++generation.current;
    // A background refresh keeps the rows on screen; a failed one leaves them as they were.
    const quiet = silent.current;
    silent.current = false;
    if (!quiet) setState({ status: 'loading' });
    cursor.current = null;
    void loadRef
      .current(undefined, controller.signal)
      .then((result) => {
        if (controller.signal.aborted || mine !== generation.current) return;
        if (!result.ok) return quiet ? undefined : setState({ status: 'failed', failure: result });
        cursor.current = result.data.nextCursor;
        setState({ status: 'ready', items: result.data.items, hasMore: result.data.nextCursor !== null, more: 'idle' });
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [key, revision]);

  const loadMore = useCallback(() => {
    const at = cursor.current;
    if (!at) return;
    const mine = generation.current;
    setState((current) => (current.status === 'ready' ? { ...current, more: 'loading' } : current));
    void loadRef.current(at, new AbortController().signal).then((result) => {
      if (mine !== generation.current) return;
      setState((current) => {
        if (current.status !== 'ready') return current;
        if (!result.ok) return { ...current, more: result };
        cursor.current = result.data.nextCursor;
        const seen = new Set(current.items.map(idRef.current));
        return {
          status: 'ready',
          items: [...current.items, ...result.data.items.filter((item) => !seen.has(idRef.current(item)))],
          hasMore: result.data.nextCursor !== null,
          more: 'idle',
        };
      });
    });
  }, []);
  return {
    state,
    loadMore,
    reload: (quietly = false) => {
      silent.current = quietly === true;
      setRevision((value) => value + 1);
    },
  };
}
