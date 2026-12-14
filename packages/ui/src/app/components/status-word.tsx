import type { ReactNode } from 'react';

export function StatusWord({ tone = 'plain', children }: { tone?: 'done' | 'waiting' | 'live' | 'plain'; children: ReactNode }) {
  return (
    <span className={`app-state app-state--${tone}`}>
      <span className="app-state__dot" aria-hidden="true" />
      {children}
    </span>
  );
}

export function Tag({ test = false, children }: { test?: boolean; children: ReactNode }) {
  return <span className={test ? 'app-tag app-tag--test' : 'app-tag'}>{children}</span>;
}
