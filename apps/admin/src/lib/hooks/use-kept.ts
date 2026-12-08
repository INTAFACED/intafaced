'use client';
import { useState } from 'react';

/**
 * The value while it is set, else the last value it had: a desk that keeps showing its last answer while the next one
 * loads reads this during render instead of copying the answer into state with an effect (garden/no-effect-in-product).
 * The customer app's equivalent is apps/customer/src/shared/kept.ts.
 */
export function useKept<T>(value: T | null): T | null {
  const [kept, setKept] = useState<T | null>(value);
  if (value !== null && value !== kept) setKept(value);
  return value ?? kept;
}
