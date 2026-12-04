import { useSyncExternalStore } from 'react';

/**
 * The way in (project-state decision PR #4333): one sheet over the page the person is on, from "Sign in to trade" to
 * "You're in.". `start` asks for an email; `about` takes the details of an address whose code was right; `checks` asks a
 * signed-in person the trading checks have not cleared for their name and country. App draws the sheet; any page opens it.
 */
export type SignUpTicket = { email: string; flowId: string; ticket: string };
type Context = {
  /** Where the person was headed, when it is not the page they are on. */
  returnTo?: string | undefined;
  invite?: string | undefined;
};
export type WayIn =
  ({ step: 'start'; email?: string | undefined } & Context) | ({ step: 'about'; signUp: SignUpTicket } & Context) | { step: 'checks' };

/** The desk a visitor's first screen is, and the page the sheet opens over when there is no other. */
export const DESK_PATH = '/trade/futures';

let open: WayIn | null = null;
let visits = 0;
const listeners = new Set<() => void>();
function set(next: WayIn | null) {
  open = next;
  for (const listener of listeners) listener();
}
export const openWayIn = (next: WayIn) => set(next);
/** `changed`: the account or its wallet changed under the page, so the page behind the sheet is drawn and read afresh. */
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
/** Goes up each time the page behind the sheet must be drawn afresh. */
export const useWayInVisits = () =>
  useSyncExternalStore(
    subscribe,
    () => visits,
    () => 0,
  );
