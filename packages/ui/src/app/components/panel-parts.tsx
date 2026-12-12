import type { ReactNode } from 'react';
import { Icon } from './icon.js';

export function PFoot({
  children,
  center = false,
  bare = false,
  col = false,
}: {
  children: ReactNode;
  center?: boolean;
  bare?: boolean;
  col?: boolean;
}) {
  const cls = `app-pfoot${center ? ' app-pfoot--center' : ''}${bare ? ' app-pfoot--bare' : ''}${col ? ' app-pfoot--col' : ''}`;
  return <div className={cls}>{children}</div>;
}

export function PanelKeys({ children, even = false }: { children: ReactNode; even?: boolean }) {
  return <div className={even ? 'app-panelkeys app-panelkeys--even' : 'app-panelkeys'}>{children}</div>;
}

export function PLine({ children, top = false, ruled = false }: { children: ReactNode; top?: boolean; ruled?: boolean }) {
  const cls = `app-pline${top ? ' app-pline--top' : ''}${ruled ? ' app-pline--ruled app-ruled' : ''}`;
  return <p className={cls}>{children}</p>;
}

export function PanelLink({
  children,
  href,
  onPress,
  plain = false,
}: {
  children: ReactNode;
  href?: string;
  onPress?: () => void;
  plain?: boolean;
}) {
  const inside = (
    <>
      {children}
      {plain ? null : <Icon name="chev" small />}
    </>
  );
  return href ? (
    <a className="app-link" href={href}>
      {inside}
    </a>
  ) : (
    <button type="button" className="app-link" onClick={onPress}>
      {inside}
    </button>
  );
}

const OPENS = { plain: 'app-opens', quiet: 'app-opens app-t3', link: 'app-link' } as const;

export function Opens({
  sheet,
  look = 'plain',
  onPress,
  children,
}: {
  sheet: string;
  look?: keyof typeof OPENS;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button type="button" className={OPENS[look]} aria-haspopup="dialog" data-opens={sheet} onClick={onPress}>
      {children}
    </button>
  );
}

export function PFig({ children, top = false }: { children: ReactNode; top?: boolean }) {
  return <div className={top ? 'app-pfig app-pfig--top' : 'app-pfig'}>{children}</div>;
}

export function What({ label, value, words = false }: { label: ReactNode; value: ReactNode; words?: boolean }) {
  return (
    <div className="app-what">
      <span className="app-what__k">{label}</span>
      <span className={words ? 'app-what__v' : 'app-what__v app-num'}>{value}</span>
    </div>
  );
}

export function SheetFootEnd({ what, children }: { what?: ReactNode; children: ReactNode }) {
  return (
    <div className="app-sheet__foot app-sheet__foot--end">
      {what}
      {children}
    </div>
  );
}

export function Tags({ children }: { children: ReactNode }) {
  return <div className="app-tags">{children}</div>;
}

export function CanDo({ items, cannot = false, label }: { items: readonly string[]; cannot?: boolean; label?: string }) {
  return (
    <ul className={cannot ? 'app-cando app-cando--no' : 'app-cando'} aria-label={label}>
      {items.map((t) => (
        <li key={t}>
          <Icon name={cannot ? 'ban' : 'check'} small />
          {t}
        </li>
      ))}
    </ul>
  );
}
