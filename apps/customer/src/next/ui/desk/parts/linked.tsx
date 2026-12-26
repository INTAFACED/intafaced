import type { ReactNode } from 'react';
import { Shell, useShell } from '../core';
import type { BoxProps } from '../parts';

/** Use the box's market and link even when two boxes disagree about the active market. */
export function Linked({ market, show, children }: Pick<BoxProps, 'market' | 'show'> & { children: ReactNode }) {
  const shell = useShell();
  return (
    <Shell.Provider value={{ ...shell, market, go: (page, id, part) => (page === 'desk' && id ? show(id) : shell.go(page, id, part)) }}>
      {children}
    </Shell.Provider>
  );
}
