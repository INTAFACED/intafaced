export const CONVERSION_LATE_FILL_HORIZON_MS = 7 * 24 * 60 * 60 * 1000;

export const CONVERSION_LATE_FILL_BACKOFF_CAPS_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000] as const;

export const CONVERSION_LATE_FILL_TICK_MS = CONVERSION_LATE_FILL_BACKOFF_CAPS_MS[0];

export const CONVERSION_LATE_FILL_VENUE_CALLS_PER_TICK = 8;

export const CONVERSION_HOLD_SWEEP_MS = 5 * 60 * 1000;

export const LATE_FILL_SWEEP_LOCK_A = 7416;
export const LATE_FILL_SWEEP_LOCK_B = 8601;

export const HOLD_SWEEP_LOCK_A = 7416;
export const HOLD_SWEEP_LOCK_B = 8602;

function hashUnit(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 10_000;
}

export function lateFillBackoffMs(rowId: string, checksCompleted: number): number {
  const step = Math.min(Math.max(checksCompleted, 1), CONVERSION_LATE_FILL_BACKOFF_CAPS_MS.length);
  const cap = CONVERSION_LATE_FILL_BACKOFF_CAPS_MS[step - 1]!;
  const half = Math.floor(cap / 2);
  return half + Math.floor((half * hashUnit(`${rowId}:${checksCompleted}`)) / 10_000);
}
