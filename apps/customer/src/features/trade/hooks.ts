import { useCallback, useEffect, useMemo, useState } from 'react';
import { useResource } from '../../shared/resource';
import type { ApiResult } from '../../shared/api';
import type { TradeApi } from './trade-api';

export function usePolled<T>(load: (signal: AbortSignal) => Promise<ApiResult<T>>, key: string, seconds = 15) {
  const result = useResource(load, key);
  useEffect(() => {
    const timer = setInterval(result.reload, seconds * 1000);
    return () => clearInterval(timer);
  }, [key, seconds]);
  return result;
}
export function useDeviceSetting<T>(key: string, initial: T, validate: (value: unknown) => value is T) {
  const read = (k: string): T => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(k) ?? 'null');
      return validate(stored) ? stored : initial;
    } catch {
      return initial;
    }
  };
  const [state, setState] = useState<{ key: string; value: T }>(() => ({ key, value: read(key) }));
  // When the key changes (another user signs in, another market), the value is read again in this same render, so the
  // value held for the old key is never written under the new one.
  let current = state;
  if (state.key !== key) {
    current = { key, value: read(key) };
    setState(current);
  }
  useEffect(() => {
    if (state.key !== key) return;
    try {
      localStorage.setItem(key, JSON.stringify(state.value));
    } catch {
      /* Display settings remain usable without browser storage. */
    }
  }, [key, state]);
  const setValue = useCallback(
    (next: T | ((prev: T) => T)) =>
      setState((s) => ({ key: s.key, value: typeof next === 'function' ? (next as (prev: T) => T)(s.value) : next })),
    [],
  );
  return [current.value, setValue] as const;
}
export function useTradeApi(factory: () => TradeApi, dependency: unknown) {
  return useMemo(factory, [dependency]);
}
