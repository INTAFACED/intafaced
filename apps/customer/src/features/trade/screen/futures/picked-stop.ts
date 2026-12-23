import { useSyncExternalStore } from 'react';
import type { PickedStop } from './row-stop';

type Shown = PickedStop & { readonly by: string; readonly sending: boolean };

let now: Shown | null = null;
const heard = new Set<() => void>();

/** The one stop picked up on this desk: its row holds it, and the chart draws it where it would go. */
export function showPickedStop(by: string, picked: PickedStop | null, sending = false): void {
  if (picked === null && now?.by !== by) return;
  now = picked && { ...picked, by, sending };
  heard.forEach((hear) => hear());
}

const watch = (hear: () => void) => {
  heard.add(hear);
  return () => void heard.delete(hear);
};
export const usePickedStop = (): Shown | null =>
  useSyncExternalStore(
    watch,
    () => now,
    () => null,
  );
