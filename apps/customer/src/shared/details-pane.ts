import { useState } from 'react';

const keyOf = (userId: string | null) => 'desktop-details:' + (userId ?? 'guest');

function kept(userId: string | null): boolean {
  try {
    return localStorage.getItem(keyOf(userId)) === 'closed';
  } catch {
    return false;
  }
}

/** Whether this person keeps the details pane beside a desktop room closed: one choice, the same in every room that has the pane. */
export function useDetailsPane(userId: string | null) {
  const [closed, setClosed] = useState(() => kept(userId));
  const close = (next: boolean) => {
    setClosed(next);
    try {
      localStorage.setItem(keyOf(userId), next ? 'closed' : 'open');
    } catch {
      return;
    }
  };
  return [closed, close] as const;
}
