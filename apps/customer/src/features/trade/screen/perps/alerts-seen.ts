import { useSyncExternalStore } from 'react';
import type { PriceAlert } from '../../../notifications';

const SEEN_KEY = 'intafaced.desk.alerts-seen';
const listeners = new Set<() => void>();
let unkept: number | null = null;

function readSeen(): number | null {
  try {
    const kept = Number(localStorage.getItem(SEEN_KEY));
    return kept > 0 ? kept : unkept;
  } catch {
    return unkept;
  }
}

function keepSeen(at: number): void {
  unkept = at;
  try {
    localStorage.setItem(SEEN_KEY, String(at));
  } catch {
    return;
  }
}

function subscribe(changed: () => void) {
  listeners.add(changed);
  window.addEventListener('storage', changed);
  return () => {
    listeners.delete(changed);
    window.removeEventListener('storage', changed);
  };
}

function seenAt(): number {
  const seen = readSeen();
  if (seen !== null) return seen;
  const now = Date.now();
  keepSeen(now);
  return now;
}

const lastFired = (row: PriceAlert): number => Date.parse(row.lastFiredAt ?? row.firedAt ?? '') || 0;

export function markAlertsSeen(rows: readonly PriceAlert[]): void {
  const newest = Math.max(0, ...rows.map(lastFired));
  if (newest <= seenAt()) return;
  keepSeen(newest);
  for (const changed of listeners) changed();
}

export function useFiredUnseen(rows: readonly PriceAlert[]): number {
  const seen = useSyncExternalStore(subscribe, seenAt, () => Infinity);
  return rows.filter((row) => lastFired(row) > seen).length;
}
