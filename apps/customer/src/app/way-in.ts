import { useSyncExternalStore } from 'react';

export type SignUpTicket = { email: string; flowId: string; ticket: string };
type Context = {
  returnTo?: string | undefined;
  invite?: string | undefined;
};
export type WayIn =
  ({ step: 'start'; email?: string | undefined } & Context) | ({ step: 'about'; signUp: SignUpTicket } & Context) | { step: 'checks' };

export const DESK_PATH = '/trade/futures';

let open: WayIn | null = null;
let visits = 0;
const listeners = new Set<() => void>();
function set(next: WayIn | null) {
  open = next;
  for (const listener of listeners) listener();
}
export const openWayIn = (next: WayIn) => set(next);
export function closeWayIn({ changed = false }: { changed?: boolean } = {}) {
  if (changed) visits += 1;
  set(null);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useWayIn = () =>
  useSyncExternalStore(
    subscribe,
    () => open,
    () => null,
  );
export const useWayInVisits = () =>
  useSyncExternalStore(
    subscribe,
    () => visits,
    () => 0,
  );
