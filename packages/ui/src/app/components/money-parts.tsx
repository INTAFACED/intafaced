import type { CSSProperties, ReactNode } from 'react';
import { Icon, type IconName } from './icon.js';

/** A field-like key that opens a list (a filter, From, To): its name and the chosen value. */
export function Pick({ label, value, onPress, icon }: { label?: ReactNode; value: ReactNode; onPress: () => void; icon?: IconName }) {
  return (
    <button type="button" className="app-pick" onClick={onPress} aria-haspopup="dialog">
      {icon && <Icon name={icon} small />}
      {label}
      <b>{value}</b>
      {!icon && <Icon name="chevdown" small />}
    </button>
  );
}

/** A panel's line of pickers and search. */
export function Filters({ children, label = 'Filters' }: { children: ReactNode; label?: string }) {
  return (
    <div className="app-filters" role="group" aria-label={label}>
      {children}
    </div>
  );
}

/** A chip that removes its filter. */
export function RemoveChip({ children, onRemove }: { children: ReactNode; onRemove: () => void }) {
  return (
    <button type="button" className="app-chip app-chip--x" onClick={onRemove}>
      {children}
      <Icon name="close" small />
    </button>
  );
}

/** A day's or a group's label inside a list; the li sits in Rows. */
export function DayLabel({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <li className="app-daylabel">
      <b>{children}</b>
      {aside !== undefined && <span>{aside}</span>}
    </li>
  );
}

/** A failed line under a list's last row: its words and one key. */
export function ErrLine({ children, action, center = false }: { children: ReactNode; action?: ReactNode; center?: boolean }) {
  return (
    <div className={center ? 'app-errline app-errline--center' : 'app-errline'} role="alert">
      <Icon name="alert" small />
      <span className={center ? undefined : 'app-grow'}>{children}</span>
      {action}
    </div>
  );
}

/** A held price: a thin bar that runs down. left is the share of the hold still left, 0 to 1. */
export function Held({ left, children }: { left: number; children?: ReactNode }) {
  const pct = Math.max(0, Math.min(1, left)) * 100;
  return (
    <div className="app-held">
      {children !== undefined && <div className="app-heldrow app-label app-t2">{children}</div>}
      <div className="app-held__bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
        <i style={{ '--app-left': `${pct}%` } as CSSProperties} />
      </div>
    </div>
  );
}

/** A code to scan beside its address and keys. code is the drawn code (an svg of rects). */
export function QrBox({ code, address, label, keys }: { code: ReactNode; address: string; label?: ReactNode; keys?: ReactNode }) {
  return (
    <div className="app-qrbox">
      <div className="app-qr">{code}</div>
      <div className="app-qrbox__stack">
        {label !== undefined && <span className="app-label app-t2">{label}</span>}
        <span className="app-qrbox__addr">{address}</span>
        {keys !== undefined && <div className="app-qrbox__keys">{keys}</div>}
      </div>
    </div>
  );
}

/** A coin mark: one grey disc, its symbol in text 1. */
export function Coin({ children, label }: { children: ReactNode; label?: string }) {
  return (
    <span className="app-coin" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      {children}
    </span>
  );
}

export type PnlPoint = { at: number; value: number };

/** The P&L line: the zero dotted, a gain's line lime, a loss's red, nothing gained grey. */
export function PnlChart({ points, label }: { points: readonly PnlPoint[]; label: string }) {
  const values = points.map((p) => p.value);
  const lo = Math.min(0, ...values);
  const hi = Math.max(0, ...values);
  const span = hi - lo || 1;
  const y = (v: number) => Math.round((1 - (v - lo) / span) * 1000) / 10;
  const x = (i: number) => Math.round((i / Math.max(1, points.length - 1)) * 1000) / 10;
  const last = values.at(-1) ?? 0;
  const trend = last > 0 ? ' app-pnlchart--gain' : last < 0 ? '' : ' app-pnlchart--flat';
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${x(i)} ${y(v)}`).join(' ');
  return (
    <div className={`app-pnlchart${trend}`} role="img" aria-label={label}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <line className="app-pnlchart__zero" x1="0" x2="100" y1={y(0)} y2={y(0)} />
        {points.length > 0 && <path className="app-pnlchart__line" d={d} />}
      </svg>
    </div>
  );
}
