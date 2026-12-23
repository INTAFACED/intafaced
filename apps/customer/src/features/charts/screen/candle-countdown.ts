import { useCallback, useRef, useSyncExternalStore } from 'react';

const DAY_S = 86_400;

export function secondsToClose(openMs: number, stepMs: number, nowMs: number): number {
  const into = Math.max(0, nowMs - openMs) % stepMs;
  return Math.ceil((stepMs - into) / 1000);
}

const two = (n: number) => String(n).padStart(2, '0');

export function countdownText(seconds: number): string {
  const hours = Math.floor((seconds % DAY_S) / 3600);
  const minutes = two(Math.floor((seconds % 3600) / 60));
  if (seconds >= DAY_S) return `${Math.floor(seconds / DAY_S)}d ${two(hours)}:${minutes}`;
  return hours > 0 ? `${hours}:${minutes}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`;
}

export function countdownWords(seconds: number): string {
  const [days, hours, minutes] = [Math.floor(seconds / DAY_S), Math.floor((seconds % DAY_S) / 3600), Math.floor((seconds % 3600) / 60)];
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m ${seconds % 60}s`;
}

export function onEachSecond(offsetMs: number, run: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const arm = () => {
    const into = (((Date.now() + offsetMs) % 1000) + 1000) % 1000;
    timer = setTimeout(() => {
      run();
      arm();
    }, 1000 - into);
  };
  arm();
  return () => clearTimeout(timer);
}

export function useClockSecond(offsetMs: number): number {
  const subscribe = useCallback((run: () => void) => onEachSecond(offsetMs, run), [offsetMs]);
  return useSyncExternalStore(subscribe, () => Math.floor((Date.now() + offsetMs) / 1000)) * 1000;
}

export function useReadClock(asOf: string | null): number {
  const seen = useRef<{ asOf: string; offsetMs: number } | null>(null);
  if (asOf !== null && asOf !== seen.current?.asOf) {
    const offsetMs = Date.parse(asOf) - Date.now();
    seen.current = { asOf, offsetMs: Math.max(offsetMs, seen.current?.offsetMs ?? -Infinity) };
  }
  return seen.current?.offsetMs ?? 0;
}
