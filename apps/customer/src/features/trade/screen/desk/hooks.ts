import { useRef, useState, useSyncExternalStore } from 'react';
import { useTimeout } from '../../../../shared/outside';
import { compareDecimal } from './deps';

export function useTickDirection(value: string | null, key: string): 'up' | 'down' | null {
  const memory = useRef<{ key: string; value: string | null; direction: 'up' | 'down' | null }>({ key, value, direction: null });
  if (memory.current.key !== key) memory.current = { key, value, direction: null };
  const m = memory.current;
  if (value !== null && m.value !== null && value !== m.value) {
    const order = compareDecimal(value, m.value);
    if (order !== null && order !== 0) m.direction = order > 0 ? 'up' : 'down';
  }
  m.value = value;
  return m.direction;
}

export function useFlash(value: string | null, key: string): 'up' | 'down' | null {
  const [flash, setFlash] = useState<'up' | 'down' | null>(null);
  const [seen, setSeen] = useState<{ key: string; value: string | null; flashed: boolean }>({ key, value, flashed: false });
  if (seen.key !== key || seen.value !== value) {
    const order = seen.key === key && seen.value !== null && value !== null ? compareDecimal(value, seen.value) : null;
    const moved = order !== null && order !== 0;
    setSeen({ key, value, flashed: moved });
    if (moved) setFlash(order > 0 ? 'up' : 'down');
  }
  useTimeout(() => setFlash(null), seen.flashed ? 600 : null, seen);
  return flash;
}

export { useNow } from '../../../../shared/outside';

export function useMinWidth(px: number): boolean {
  const query = `(min-width: ${px}px)`;
  return useSyncExternalStore(
    (listener) => {
      const list = window.matchMedia(query);
      list.addEventListener('change', listener);
      return () => list.removeEventListener('change', listener);
    },
    () => window.matchMedia(query).matches,
    () => true,
  );
}
