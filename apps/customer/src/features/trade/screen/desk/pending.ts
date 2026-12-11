import { useCallback, useState } from 'react';
import { useEventListener, useWhenSet } from '../../../../shared/outside';
import { z } from 'zod';
import { draftSchema } from '../../trade-api';
import { forgetReviewId } from './review-id';

const pendingSchema = z.object({
  kind: z.enum(['place', 'cancel', 'amend', 'replace', 'convert', 'rfq', 'position', 'algo', 'copy', 'grid']),
  symbol: z.string(),
  id: z.string(),
  orderId: z.string().optional(),
  startedAt: z.number(),
  draft: draftSchema.optional(),
});
export type Pending = z.infer<typeof pendingSchema>;

const pendingKey = (userId: string) => `trade-pending:${userId}`;
const CHANGE = 'trade-pending-change';

export type PendingState = { state: 'none' } | { state: 'pending'; value: Pending } | { state: 'unreadable' };

function readPending(userId: string, storage: Pick<Storage, 'getItem'> = localStorage): PendingState {
  try {
    const raw = storage.getItem(pendingKey(userId));
    if (raw === null) return { state: 'none' };
    const parsed = pendingSchema.safeParse(JSON.parse(raw));
    return parsed.success ? { state: 'pending', value: parsed.data } : { state: 'unreadable' };
  } catch {
    return { state: 'unreadable' };
  }
}

export type Reservation = 'reserved' | 'pending' | 'unreadable' | 'other-tab' | 'no-locks' | 'no-storage';

export async function reserve(userId: string, value: Pending): Promise<Reservation> {
  if (!navigator.locks) return 'no-locks';
  return new Promise<Reservation>((resolve) => {
    void navigator.locks.request(`trade-account:${userId}`, { ifAvailable: true }, (lock) => {
      if (!lock) return resolve('other-tab');
      const existing = readPending(userId);
      if (existing.state === 'pending') return resolve('pending');
      if (existing.state === 'unreadable') return resolve('unreadable');
      try {
        localStorage.setItem(pendingKey(userId), JSON.stringify(pendingSchema.parse(value)));
      } catch {
        return resolve('no-storage');
      }
      window.dispatchEvent(new Event(CHANGE));
      resolve('reserved');
    });
  });
}

export function release(userId: string, id: string): void {
  forgetReviewId(id);
  const current = readPending(userId);
  if (current.state === 'unreadable' || (current.state === 'pending' && current.value.id !== id)) return;
  try {
    localStorage.removeItem(pendingKey(userId));
  } catch {
  }
  window.dispatchEvent(new Event(CHANGE));
}

export function usePendingOrder(userId: string | null): PendingState {
  const read = useCallback((): PendingState => (userId ? readPending(userId) : { state: 'none' }), [userId]);
  const [state, setState] = useState<PendingState>(read);
  const update = () => setState(read());
  useEventListener(window, 'storage', update);
  useEventListener(window, CHANGE, update);
  useWhenSet(read, (current) => setState(current()));
  return state;
}

const inFlight = new Set<string>();
const announce = (): void => {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(CHANGE));
};
export const markInFlight = (id: string): void => {
  inFlight.add(id);
  announce();
};
export const unmarkInFlight = (id: string): void => {
  inFlight.delete(id);
  announce();
};
export const isInFlight = (id: string): boolean => inFlight.has(id);

const CHECK_NOW = 'trade-pending-check';
export const requestCheck = (): void => void window.dispatchEvent(new Event(CHECK_NOW));
export const onCheckRequested = (listener: () => void): (() => void) => {
  window.addEventListener(CHECK_NOW, listener);
  return () => window.removeEventListener(CHECK_NOW, listener);
};
