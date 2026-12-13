import { useState } from 'react';

export function useHeldBy<T>(value: T, key: string): T {
  const [held, setHeld] = useState({ key, value });
  if (held.key === key) return held.value;
  setHeld({ key, value });
  return value;
}

export function useTimeOf(...inputs: readonly unknown[]): number {
  const [held, setHeld] = useState(() => ({ inputs, at: Date.now() }));
  if (inputs.length === held.inputs.length && inputs.every((input, i) => Object.is(input, held.inputs[i]))) return held.at;
  const next = { inputs, at: Date.now() };
  setHeld(next);
  return next.at;
}
