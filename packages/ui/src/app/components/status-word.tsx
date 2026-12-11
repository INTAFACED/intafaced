import type { ReactNode } from 'react';

/** A status written once: a dot and a word. The dot is white or grey, never lime and never amber. */
export function StatusWord({ tone = 'plain', children }: { tone?: 'done' | 'waiting' | 'live' | 'plain'; children: ReactNode }) {
  return (
    <span className={`app-state app-state--${tone}`}>
      <span className="app-state__dot" aria-hidden="true" />
      {children}
    </span>
  );
}

/** A tag; the TEST tag is amber, the only amber on a screen besides the TEST bar. */
export function Tag({ test = false, children }: { test?: boolean; children: ReactNode }) {
  return <span className={test ? 'app-tag app-tag--test' : 'app-tag'}>{children}</span>;
}
