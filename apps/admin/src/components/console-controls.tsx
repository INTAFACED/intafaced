'use client';

import type { ReactNode } from 'react';
import { useHydrated } from '@/lib/hooks/use-outside';

export function ConsoleControls({ children }: { children: ReactNode }) {
  const hydrated = useHydrated();
  return (
    <fieldset className="adm-console-controls" role="presentation" disabled={!hydrated} data-testid="console-controls">
      {children}
    </fieldset>
  );
}
