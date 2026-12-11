import type { ReactNode } from 'react';
import { Icon, type IconName } from './icon.js';

export function Note({
  name,
  children,
  keys,
  center = false,
}: {
  name: ReactNode;
  children?: ReactNode;
  keys?: ReactNode;
  center?: boolean;
}) {
  return (
    <div className={center ? 'app-note app-note--center' : 'app-note'} role="status">
      <span className="app-note__name">{name}</span>
      {children !== undefined && <p>{children}</p>}
      {keys !== undefined && <div className="app-note__keys">{keys}</div>}
    </div>
  );
}

export function Banner({
  icon = 'lock',
  title,
  children,
  actions,
  label,
}: {
  icon?: IconName;
  title: ReactNode;
  children?: ReactNode;
  actions?: ReactNode;
  label?: string;
}) {
  return (
    <section className="app-banner" aria-label={label}>
      <span className="app-banner__disc">
        <Icon name={icon} />
      </span>
      <div className="app-banner__txt">
        <h2 className="app-head">{title}</h2>
        {children !== undefined && <p>{children}</p>}
      </div>
      {actions !== undefined && <div className="app-banner__do">{actions}</div>}
    </section>
  );
}

export function Waiting({ rows = 3, label }: { rows?: number; label: string }) {
  return (
    <ul className="app-skel" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <li key={i}>
          <span className="app-skel__lead" />
          <span className="app-skel__main">
            <b />
            <b />
          </span>
          <u />
        </li>
      ))}
    </ul>
  );
}

export function Failed({ name, sub, action }: { name: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="app-fail" role="alert">
      <span className="app-fail__lead">
        <Icon name="close" small />
      </span>
      <span className="app-fail__main">
        <span className="app-fail__name">{name}</span>
        {sub !== undefined && <span className="app-fail__sub">{sub}</span>}
      </span>
      {action}
    </div>
  );
}

export function PanelFoot({ children }: { children: ReactNode }) {
  return <div className="app-pfoot">{children}</div>;
}

export function PanelLine({ children }: { children: ReactNode }) {
  return <p className="app-pline">{children}</p>;
}
