import { useEffect, useRef } from 'react';

export function useSaveOnChange<T>(value: T, key: string, write: (key: string, value: T) => boolean, onSaved: (ok: boolean) => void): void {
  const latest = useRef({ write, onSaved });
  latest.current = { write, onSaved };
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    latest.current.onSaved(latest.current.write(key, value));
  }, [value, key]);
}
