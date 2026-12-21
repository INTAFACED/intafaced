import { useState } from 'react';

export function useDesktopDetails(userId: string | null) {
  const key = userId ? 'intafaced.desktop.details.' + userId : null;
  const [open, setOpen] = useState(() => {
    try {
      return !key || localStorage.getItem(key) !== 'closed';
    } catch {
      return true;
    }
  });

  const toggle = () => {
    setOpen(!open);
    if (!key) return;
    try {
      if (open) localStorage.setItem(key, 'closed');
      else localStorage.removeItem(key);
    } catch {
      return;
    }
  };
  return { open, toggle };
}
