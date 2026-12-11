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
