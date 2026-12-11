import type { ReactNode } from 'react';
import { Icon } from './icon.js';

/** A panel's foot: one key or door under its rows, on a hairline. */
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

/** Keys inside a panel, under its figures; even: side by side at equal widths. */
export function PanelKeys({ children, even = false }: { children: ReactNode; even?: boolean }) {
  return <div className={even ? 'app-panelkeys app-panelkeys--even' : 'app-panelkeys'}>{children}</div>;
}

/** A line of grey words in a panel, under its rows or its figures. */
export function PLine({ children, top = false, ruled = false }: { children: ReactNode; top?: boolean; ruled?: boolean }) {
  const cls = `app-pline${top ? ' app-pline--top' : ''}${ruled ? ' app-pline--ruled app-ruled' : ''}`;
  return <p className={cls}>{children}</p>;
}

/** A panel head's link: where the whole list lives. */
export function PanelLink({ children, href, onPress }: { children: ReactNode; href?: string; onPress?: () => void }) {
  const inside = (
    <>
      {children}
      <Icon name="chev" small />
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

/** A figure and its unit inside a panel, with a line of context. */
export function PFig({ children, top = false }: { children: ReactNode; top?: boolean }) {
  return <div className={top ? 'app-pfig app-pfig--top' : 'app-pfig'}>{children}</div>;
}

/** What a choice costs, or a plain line, before a sheet's end key. */
export function What({ label, value }: { label: ReactNode; value: ReactNode }) {
  return (
    <div className="app-what">
      <span className="app-what__k">{label}</span>
      <span className="app-what__v app-num">{value}</span>
    </div>
  );
}

/** A sheet's foot whose key is not a money flow's last step: the key at its own width, at the end. */
export function SheetFootEnd({ what, children }: { what?: ReactNode; children: ReactNode }) {
  return (
    <div className="app-sheet__foot app-sheet__foot--end">
      {what}
      {children}
    </div>
  );
}

/** A quiet tag row under a name. */
export function Tags({ children }: { children: ReactNode }) {
  return <div className="app-tags">{children}</div>;
}

/** What a thing can or cannot do: a short list, each line with its mark. */
export function CanDo({ items, cannot = false, label }: { items: readonly string[]; cannot?: boolean; label?: string }) {
  return (
    <ul className={cannot ? 'app-cando app-cando--no' : 'app-cando'} aria-label={label}>
      {items.map((t) => (
        <li key={t}>
          <Icon name={cannot ? 'close' : 'check'} small />
          {t}
        </li>
      ))}
    </ul>
  );
}
