import type { ReactNode } from 'react';

export type Span = 3 | 4 | 5 | 6 | 7 | 8 | 12;
const only = (on: 'phone' | 'laptop' | undefined) => (on === 'phone' ? ' app-only-p' : on === 'laptop' ? ' app-only-l' : '');

/** A page's 12-column grid on a laptop, one column on a phone. */
export function Grid({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="app-grid" aria-label={label}>
      {children}
    </div>
  );
}

/** One cell of the Grid, spanning that many of its 12 laptop columns; a stack holds panels one under another. */
export function Col({
  span = 12,
  stack = false,
  children,
  on,
}: {
  span?: Span;
  stack?: boolean | 'col';
  children: ReactNode;
  on?: 'phone' | 'laptop';
}) {
  const cls = `app-c${span}${stack ? ' app-stack' : ''}${stack === 'col' ? ' app-stack--col' : ''}${only(on)}`;
  return <div className={cls}>{children}</div>;
}

/** A screen's head: on a laptop the title, its words and a quiet aside; on a phone one short lede line. */
export function PageHead({ title, words, aside, lede }: { title: ReactNode; words?: ReactNode; aside?: ReactNode; lede?: ReactNode }) {
  return (
    <>
      <div className="app-c12 app-pagehead app-only-l">
        <h1 className="app-title">{title}</h1>
        {words !== undefined && <span className="app-label app-t2">{words}</span>}
        {aside !== undefined && <span className="app-label app-t3">{aside}</span>}
      </div>
      {lede !== undefined && <Lede>{lede}</Lede>}
    </>
  );
}

/** The phone's one short line under the bar's title. */
export function Lede({ children }: { children: ReactNode }) {
  return <p className="app-lede app-only-p">{children}</p>;
}

/** Shown only on a phone or only on a laptop. */
export function OnlyOn({ on, children }: { on: 'phone' | 'laptop'; children: ReactNode }) {
  return <div className={only(on).trim()}>{children}</div>;
}
