import { useCallback, useRef } from 'react';
import { useDeviceStored } from '../../shared/device-stored';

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
  const [value, set] = useDeviceStored(key, read, keep);
  const latest = useRef(set);
  latest.current = set;
  const setValue = useCallback((next: T | ((prev: T) => T)) => latest.current(next), []);
  return [value, setValue] as const;
}
