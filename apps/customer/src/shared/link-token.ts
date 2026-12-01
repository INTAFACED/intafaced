/**
 * The token a mail link carries (`?token=`), read once, and the address bar kept free of it
 * (garden/no-effect-in-product): once the page is on screen its query leaves the address bar and history, so the token
 * is not kept there or shared by a copied address. Knows no screen.
 */
import { useEffect, useRef } from 'react';

/** The `token` in `search` as the page first read it; the address bar loses its query once the page is shown. */
export function useLinkToken(search: string = location.search): string {
  const token = useRef(new URLSearchParams(search).get('token')?.trim() ?? '').current;
  useEffect(() => {
    if (location.search) history.replaceState(history.state, '', location.pathname);
  }, []);
  return token;
}
