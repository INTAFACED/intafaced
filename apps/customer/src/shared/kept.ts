import { useState } from 'react';

/**
 * The value while it is set, else the last value it had: a room that keeps showing its last answer while a new one loads
 * reads this during render instead of copying the answer into state with an effect (garden/no-effect-in-product).
 */
export function useKept<T>(value: T | null): T | null {
  const [kept, setKept] = useState<T | null>(value);
  if (value !== null && value !== kept) setKept(value);
  return value ?? kept;
}
