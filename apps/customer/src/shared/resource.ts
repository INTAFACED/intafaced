import { createContext, createElement, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { authoredRefusal, type ApiResult } from './api';

export type Resource<T> =
  { status: 'loading' } | { status: 'ready'; data: T } | { status: 'failed'; failure: Extract<ApiResult<T>, { ok: false }> };

export type ResourceOverride = <T>(
  load: (signal: AbortSignal) => Promise<ApiResult<T>>,
  key: string,
) => { resource: Resource<T>; reload: () => void };

const ResourceOverrideContext = createContext<ResourceOverride | null>(null);

const LOADING_OVERRIDE: ResourceOverride = () => ({ resource: { status: 'loading' }, reload: () => undefined });

export function TestResourceProvider({ value = LOADING_OVERRIDE, children }: { value?: ResourceOverride; children: ReactNode }) {
  return createElement(ResourceOverrideContext.Provider, { value }, children);
}

export function useResource<T>(
  load: (signal: AbortSignal) => Promise<ApiResult<T>>,
  key: string,
  askAgainMs?: (failure: Extract<ApiResult<T>, { ok: false }>, attempt: number) => number | null,
): { resource: Resource<T>; reload: () => void } {
  const override = useContext(ResourceOverrideContext);
  const [revision, setRevision] = useState(0);
  const effectiveKey = `${key}:${revision}`;
  const [state, setState] = useState<{ key: string; resource: Resource<T> }>({ key: effectiveKey, resource: { status: 'loading' } });
  const latest = useRef({ load, askAgainMs });
  latest.current = { load, askAgainMs };
  useEffect(() => {
    if (override) return;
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
  }, [effectiveKey, override]);
  const reload = useCallback(() => setRevision((value) => value + 1), []);
  if (override) {
    return override(load, key);
  }
  return { resource: state.key === effectiveKey ? state.resource : { status: 'loading' }, reload };
}

export function held<T>(): Promise<ApiResult<T>> {
  return new Promise<ApiResult<T>>(() => {});
}
