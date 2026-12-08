/**
 * The time left until a chart's current candle closes: from the newest candle's own open time and the interval, on the
 * clock the chart is read by. A candle the chart has not read yet counts too: the moment one closes the next has begun.
 */
import { useRef } from 'react';

const DAY_S = 86_400;

/** Whole seconds until the current candle closes, never 0: at the moment it closes, the next one's whole length. */
export function secondsToClose(openMs: number, stepMs: number, nowMs: number): number {
  const into = Math.max(0, nowMs - openMs) % stepMs;
  return Math.max(1, Math.ceil(into / 1000));
}

const two = (n: number) => String(n).padStart(2, '0');

/** "04:32" under an hour, "3:04:32" under a day, then "6d 03:04" (days, hours and minutes), so it fits the price scale. */
export function countdownText(seconds: number): string {
  const hours = Math.floor((seconds % DAY_S) / 3600);
  const minutes = two(Math.floor((seconds % 3600) / 60));
  if (seconds >= DAY_S) return `${Math.floor(seconds / DAY_S)}d ${two(hours)}:${minutes}`;
  return hours > 0 ? `${hours}:${minutes}:${two(seconds % 60)}` : `${minutes}:${two(seconds % 60)}`;
}

/**
 * How far the clock that stamps a read (`asOf`) is ahead of this device's, in ms. Each read arrives a little after it was
 * stamped, so the largest difference seen is the nearest one; the first read of an old answer is corrected by the next.
 */
export function useReadClock(asOf: string | null): number {
  const seen = useRef<{ asOf: string; offsetMs: number } | null>(null);
  if (asOf !== null && asOf !== seen.current?.asOf) {
    const offsetMs = Date.parse(asOf) - Date.now();
    seen.current = { asOf, offsetMs: Math.max(offsetMs, seen.current?.offsetMs ?? -Infinity) };
  }
  return seen.current?.offsetMs ?? 0;
}
