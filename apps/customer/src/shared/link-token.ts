/**
 * The token a mailed link carries (`?token=`, or `#token=` for one that must never reach a server log), read once when the
 * page opens (garden/no-effect-in-product). It then leaves the address bar, so it is not kept in history or shared by a
 * copied address. Every page a mailed one-time link opens reads it this way; a room handed its query reads `given`. Knows no screen.
 */
import { useEffect, useRef } from 'react';

export function useLinkToken(from: 'search' | 'hash' = 'search', given?: string): string {
  const token = useRef(
    new URLSearchParams(given ?? (from === 'hash' ? location.hash.slice(1) : location.search)).get('token')?.trim() ?? '',
  ).current;
  useEffect(() => {
    if (location.search || (from === 'hash' && location.hash)) history.replaceState(history.state, '', location.pathname);
  }, [from]);
  return token;
}
