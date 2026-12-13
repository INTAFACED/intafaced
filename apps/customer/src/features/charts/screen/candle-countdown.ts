import { useRef } from 'react';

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

export function useReadClock(asOf: string | null): number {
  const seen = useRef<{ asOf: string; offsetMs: number } | null>(null);
  if (asOf !== null && asOf !== seen.current?.asOf) {
    const offsetMs = Date.parse(asOf) - Date.now();
    seen.current = { asOf, offsetMs: Math.max(offsetMs, seen.current?.offsetMs ?? -Infinity) };
  }
  return seen.current?.offsetMs ?? 0;
}
