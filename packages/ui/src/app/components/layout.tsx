import { createContext, useContext, useLayoutEffect, type ReactNode } from 'react';

type Back = { href: string; label: string };
export type PhoneBar = { title: ReactNode; back?: Back };
export const PhoneTitle = createContext<((bar: PhoneBar | undefined) => void) | null>(null);
export const PhoneBack = createContext<((on: boolean) => void) | null>(null);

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

export function PhoneHead({ title, back }: { title: ReactNode; back?: Back }) {
  const toBar = useContext(PhoneTitle);
  const href = back?.href;
  const label = back?.label;
  useLayoutEffect(() => {
    toBar?.({ title, ...(href !== undefined && label !== undefined ? { back: { href, label } } : {}) });
    return () => toBar?.(undefined);
  }, [toBar, title, href, label]);
  return null;
}

export function PageHead({
  title,
  phoneTitle = title,
  words,
  aside,
  tag,
  lede,
}: {
  title: ReactNode;
  phoneTitle?: ReactNode;
  words?: ReactNode;
  aside?: ReactNode;
  tag?: ReactNode;
  lede?: ReactNode;
}) {
  return (
    <>
      <PhoneHead title={phoneTitle} />
      <div className="app-c12 app-pagehead app-only-l">
        <h1 className="app-title">{title}</h1>
        {words !== undefined && <span className="app-label app-t2">{words}</span>}
        {aside !== undefined && <span className="app-label app-t3">{aside}</span>}
        {tag}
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
