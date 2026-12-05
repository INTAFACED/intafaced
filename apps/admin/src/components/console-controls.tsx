'use client';

import type { ReactNode } from 'react';
import { useHydrated } from '@/lib/hooks/use-outside';

/**
 * Every desk's controls, served disabled until React runs the page. A pick or a keystroke on the served HTML is not in a
 * desk's state, and hydration puts the control back (J-academy-14 #1, J-campaigns-17 #1, J-ops-console-02 #6,
 * J-support-public-12 #5), so the console holds them all here, once, instead of desk by desk. The fieldset draws no box.
 * A desk behind its own `loading.tsx` may hydrate after this opens; it keeps its own gate.
 */
export function ConsoleControls({ children }: { children: ReactNode }) {
  const hydrated = useHydrated();
  return (
    <fieldset className="adm-console-controls" role="presentation" disabled={!hydrated} data-testid="console-controls">
      {children}
    </fieldset>
  );
}
