'use client';
import { useCallback, useEffect, useRef, useSyncExternalStore, type RefObject } from 'react';

function useLatest<T>(value: T): RefObject<T> {
  const latest = useRef(value);
  latest.current = value;
  return latest;
}

export function useMounted(): RefObject<boolean> {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

export function useLeaveSignal(): () => AbortSignal | undefined {
  const alive = useRef<AbortController | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    alive.current = controller;
    return () => controller.abort();
  }, []);
  return useCallback(() => alive.current?.signal, []);
}

export function useInterval(callback: () => void, ms: number | null): void {
  const latest = useLatest(callback);
  useEffect(() => {
    if (ms === null) return;
    const timer = setInterval(() => latest.current(), ms);
    return () => clearInterval(timer);
  }, [ms, latest]);
}

export function useTimeout(callback: () => void, ms: number | null): void {
  const latest = useLatest(callback);
  useEffect(() => {
    if (ms === null) return;
    const timer = setTimeout(() => latest.current(), ms);
    return () => clearTimeout(timer);
  }, [ms, latest]);
}

export function useEventListener<E extends Event = Event>(
  target: EventTarget | null | undefined,
  type: string,
  handler: (event: E) => void,
): void {
  const latest = useLatest(handler);
  useEffect(() => {
    if (!target) return;
    const listener = (event: Event) => latest.current(event as E);
    target.addEventListener(type, listener);
    return () => target.removeEventListener(type, listener);
  }, [target, type, latest]);
}

export function useCommittedRef<T>(ref: RefObject<T>, value: T): void {
  useEffect(() => {
    ref.current = value;
  });
}

export function useFocusOnChange(ref: RefObject<HTMLElement | null>, key: unknown): void {
  useEffect(() => {
    ref.current?.focus();
  }, [ref, key]);
}

export function useBodyData(marks: Record<string, string | undefined>): void {
  const signature = JSON.stringify(marks);
  useEffect(() => {
    const set = JSON.parse(signature) as Record<string, string | undefined>;
    for (const [name, value] of Object.entries(set)) {
      if (value === undefined) delete document.body.dataset[name];
      else document.body.dataset[name] = value;
    }
    return () => {
      for (const name of Object.keys(set)) delete document.body.dataset[name];
    };
  }, [signature]);
}

const noSubscription = () => () => {};

export function useHydrated(): boolean {
  return useSyncExternalStore(
    noSubscription,
    () => true,
    () => false,
  );
}

export function useBodyDataWatch(attributes: readonly string[], onChange: () => void, active = true): void {
  const latest = useLatest(onChange);
  const signature = attributes.join(' ');
  useEffect(() => {
    if (!active) return;
    latest.current();
    const observer = new MutationObserver(() => latest.current());
    observer.observe(document.body, { attributes: true, attributeFilter: signature.split(' ') });
    return () => observer.disconnect();
  }, [active, signature, latest]);
}
