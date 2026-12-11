import type { ReactNode } from 'react';

/**
 * The APP look inside another frame: the tokens (APP_SCOPE, [data-system='app']) and the page frame of the shell's
 * main, without its full-screen height. A screen not drawn inside Shell wraps itself in this.
 */
export function AppScope({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div data-system="app" className="app-shell app-scope" aria-label={label}>
      {children}
    </div>
  );
}
