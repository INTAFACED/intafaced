import { useCallback, useEffect, useRef, useState } from 'react';
import { authoredRefusal, type ApiResult } from './api';

export type Resource<T> =
  { status: 'loading' } | { status: 'ready'; data: T } | { status: 'failed'; failure: Extract<ApiResult<T>, { ok: false }> };

export function useResource<T>(
  load: (signal: AbortSignal) => Promise<ApiResult<T>>,
  key: string,
  askAgainMs?: (failure: Extract<ApiResult<T>, { ok: false }>, attempt: number) => number | null,
): { resource: Resource<T>; reload: () => void } {
  const [revision, setRevision] = useState(0);
  const effectiveKey = `${key}:${revision}`;
  const [state, setState] = useState<{ key: string; resource: Resource<T> }>({ key: effectiveKey, resource: { status: 'loading' } });
  const latest = useRef({ load, askAgainMs });
  latest.current = { load, askAgainMs };
  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    setState({ key: effectiveKey, resource: { status: 'loading' } });
    const ask = async (attempt: number) => {
      const result = await latest.current.load(controller.signal).catch(() => authoredRefusal('error', { key: 'loadFailed' }));
      if (controller.signal.aborted) return;
      setState({
        key: effectiveKey,
        resource: result.ok ? { status: 'ready', data: result.data } : { status: 'failed', failure: result },
      });
      const wait = result.ok ? null : (latest.current.askAgainMs?.(result, attempt) ?? null);
      if (wait !== null) timer = setTimeout(() => void ask(attempt + 1), wait);
    };
    void ask(0);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [effectiveKey]);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  return { resource: state.key === effectiveKey ? state.resource : { status: 'loading' }, reload };
}

export function held<T>(): Promise<ApiResult<T>> {
  return new Promise<ApiResult<T>>(() => {});
}
