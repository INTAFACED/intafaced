/** A shared trade's link. The code stays behind the `#`, so no request ever carries it, and it leaves the address at once. */
const MARK = '#take=';
const KEPT = 'if.trade.shared';

export const sharedTradePath = (code: string): string => `/trade/futures${MARK}${code}`;

const listeners = new Set<() => void>();
let shown: string | null = null;

function keep(code: string | null): void {
  shown = code;
  try {
    if (code === null) sessionStorage.removeItem(KEPT);
    else sessionStorage.setItem(KEPT, code);
  } catch {
    // A browser that keeps nothing still shows the link in this page.
  }
  for (const listener of listeners) listener();
}

function catchFromAddress(): boolean {
  if (!location.hash.startsWith(MARK)) return false;
  const code = location.hash.slice(MARK.length);
  history.replaceState(history.state, '', location.pathname + location.search);
  keep(code);
  return true;
}

/** Runs before the first screen is drawn: a sign-in address made from this page must not hold the code either. */
export function watchSharedTrades(): void {
  window.addEventListener('hashchange', catchFromAddress);
  if (catchFromAddress()) return;
  try {
    shown = sessionStorage.getItem(KEPT);
  } catch {
    shown = null;
  }
}

export const sharedTradeCode = (): string | null => shown;
export const dropSharedTrade = (): void => keep(null);
export function subscribeSharedTrade(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
