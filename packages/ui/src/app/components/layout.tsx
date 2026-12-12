import { createContext, useContext, useLayoutEffect, type ReactNode } from 'react';

export const PhoneTitle = createContext<((title: ReactNode) => void) | null>(null);
export const PhoneBack = createContext<((on: boolean) => void) | null>(null);

/** A page drawn with no title in the phone's bar but a Back key beside the search field (the coin page: data-back, no data-title). */
export function BackBesideSearch() {
  const toBar = useContext(PhoneBack);
  useLayoutEffect(() => {
    toBar?.(true);
    return () => toBar?.(false);
  }, [toBar]);
  return null;
}

export type Span = 3 | 4 | 5 | 6 | 7 | 8 | 12;
const only = (on: 'phone' | 'laptop' | undefined) => (on === 'phone' ? ' app-only-p' : on === 'laptop' ? ' app-only-l' : '');

export function Grid({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <div className="app-grid" aria-label={label}>
      {children}
    </div>
  );
}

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

export function PageHead({ title, words, aside, lede }: { title: ReactNode; words?: ReactNode; aside?: ReactNode; lede?: ReactNode }) {
  const toBar = useContext(PhoneTitle);
  useLayoutEffect(() => {
    toBar?.(title);
    return () => toBar?.(undefined);
  }, [toBar, title]);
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

export function Lede({ children }: { children: ReactNode }) {
  return <p className="app-lede app-only-p">{children}</p>;
}

export function OnlyOn({ on, children }: { on: 'phone' | 'laptop'; children: ReactNode }) {
  return <div className={only(on).trim()}>{children}</div>;
}
