import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type RefObject } from 'react';

function useLatest<T>(value: T): RefObject<T> {
  const latest = useRef(value);
  latest.current = value;
  return latest;
}

export function useMounted(fromFirstRender = false): RefObject<boolean> {
  const mounted = useRef(fromFirstRender);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}

function onEachTurn(run: () => void, ms: number, clockOffsetMs: number): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const arm = () => {
    const into = (((Date.now() + clockOffsetMs) % ms) + ms) % ms;
    timer = setTimeout(() => {
      run();
      arm();
    }, ms - into);
  };
  arm();
  return () => clearTimeout(timer);
}

export function useInterval(callback: () => void, ms: number | null, onTurnsOfClock?: number): void {
  const latest = useLatest(callback);
  useEffect(() => {
    if (ms === null) return;
    if (onTurnsOfClock !== undefined) return onEachTurn(() => latest.current(), ms, onTurnsOfClock);
    const timer = setInterval(() => latest.current(), ms);
    return () => clearInterval(timer);
  }, [ms, onTurnsOfClock, latest]);
}

export function useTimeout(callback: () => void, ms: number | null, restart?: unknown): void {
  const latest = useLatest(callback);
  useEffect(() => {
    if (ms === null) return;
    const timer = setTimeout(() => latest.current(), ms);
    return () => clearTimeout(timer);
  }, [ms, restart, latest]);
}

export function useWhenSet<T>(value: T | null, callback: (value: T) => void): void {
  const latest = useLatest(callback);
  useEffect(() => {
    if (value !== null) latest.current(value);
  }, [value, latest]);
}

export function useNow(ms: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useInterval(() => setNow(Date.now()), ms);
  return now;
}

export function useNowOnTheSecond(offsetMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useInterval(() => setNow(Date.now()), 1000, offsetMs);
  return now;
}

type Target = EventTarget | null | undefined;

export function useEventListener<E extends Event = Event>(
  target: Target | RefObject<EventTarget | null>,
  type: string,
  handler: (event: E) => void,
  options?: boolean | AddEventListenerOptions,
): void {
  const latest = useLatest(handler);
  const capture = typeof options === 'boolean' ? options : (options?.capture ?? false);
  const passive = typeof options === 'object' ? options.passive : undefined;
  useEffect(() => {
    const node = target && 'current' in target ? target.current : target;
    if (!node) return;
    const listener = (event: Event) => latest.current(event as E);
    node.addEventListener(type, listener, { capture, passive });
    return () => node.removeEventListener(type, listener, { capture });
  }, [target, type, capture, passive, latest]);
}

export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => window.matchMedia(query).matches,
    () => false,
  );
}

export function observeResize(targets: Element | readonly Element[], onResize: () => void): () => void {
  if (typeof ResizeObserver === 'undefined') return () => {};
  const observer = new ResizeObserver(() => onResize());
  const list = Array.isArray(targets) ? targets : [targets];
  for (const target of list) observer.observe(target);
  return () => observer.disconnect();
}

export function useResizeObserver(ref: RefObject<Element | null>, onResize: () => void): void {
  const latest = useLatest(onResize);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    return observeResize(node, () => latest.current());
  }, [ref, latest]);
}

export function useContainerQueryWidth(from: Element | null, containerName: string): number | null {
  const [width, setWidth] = useState<number | null>(null);
  useEffect(() => {
    let box: Element | null = from;
    while (box && !(getComputedStyle(box).containerName ?? '').split(/\s+/).includes(containerName)) box = box.parentElement;
    if (!box || typeof ResizeObserver === 'undefined') return setWidth(box ? null : Infinity);
    const container = box;
    const read = () => {
      const style = getComputedStyle(container);
      const padding = parseFloat(style.paddingInlineStart) + parseFloat(style.paddingInlineEnd);
      const border = parseFloat(style.borderInlineStartWidth) + parseFloat(style.borderInlineEndWidth);
      setWidth(container.getBoundingClientRect().width - padding - border);
    };
    read();
    return observeResize(container, read);
  }, [from, containerName]);
  return width;
}
