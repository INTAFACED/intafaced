import { useState, type JSX, type ReactNode } from 'react';
import { Press } from '../bits.tsx';

/** One press puts a link or an address where it can be sent from. */
export function Copy({ of, children }: { of: string; children: ReactNode }): JSX.Element {
  const [done, set] = useState(false);
  return (
    <Press quiet press={() => void navigator.clipboard.writeText(of).then(() => set(true))}>
      {done ? 'Copied' : children}
    </Press>
  );
}
