import { useCallback, useRef } from 'react';
import { useDeviceStored } from '../../shared/device-stored';

/* Display settings remain usable without browser storage. */
const keep = () => {};

export function useDeviceSetting<T>(key: string, initial: T, validate: (value: unknown) => value is T) {
  const read = (): T => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
      return validate(stored) ? stored : initial;
    } catch {
      return initial;
    }
  };
  // When the key changes (another user signs in, another market), the value is read again in this same render, so the
  // value held for the old key is never written under the new one.
  const [value, set] = useDeviceStored(key, read, keep);
  // One setter for the room's life, as React's own: a room may name it in a callback's or a hook's inputs.
  const latest = useRef(set);
  latest.current = set;
  const setValue = useCallback((next: T | ((prev: T) => T)) => latest.current(next), []);
  return [value, setValue] as const;
}
