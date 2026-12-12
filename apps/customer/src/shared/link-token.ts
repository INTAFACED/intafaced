import { useEffect, useRef } from 'react';

export function useLinkToken(from: 'search' | 'hash' = 'search', given?: string): string {
  const token = useRef(
    new URLSearchParams(given ?? (from === 'hash' ? location.hash.slice(1) : location.search)).get('token')?.trim() ?? '',
  ).current;
  useEffect(() => {
    const kept = new URLSearchParams(location.search);
    kept.delete('token');
    if (location.search || (from === 'hash' && location.hash))
      history.replaceState(history.state, '', location.pathname + (kept.size ? `?${kept}` : ''));
  }, [from]);
  return token;
}
