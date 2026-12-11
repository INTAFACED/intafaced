import type { ReactNode } from 'react';

export function AppScope({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div data-system="app" className="app-shell app-scope" aria-label={label}>
      {children}
    </div>
  );
}
