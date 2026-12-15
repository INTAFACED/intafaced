import type { ReactNode } from 'react';
import { Icon, type IconName } from './icon.js';

export function Note({
  name,
  sub,
  disc,
  keys,
  center = false,
  tight = false,
}: {
  name: ReactNode;
  sub?: ReactNode;
  disc?: IconName;
  keys?: ReactNode;
  center?: boolean;
  tight?: boolean;
}) {
  const cls = `app-note${center ? ' app-note--center' : ''}${center && tight ? ' app-note--tight' : ''}`;
  return (
    <div className={cls}>
      {disc && (
        <span className="app-note__disc" aria-hidden="true">
          <Icon name={disc} />
        </span>
      )}
      <span className={center ? 'app-head' : 'app-note__name'}>{name}</span>
      {sub !== undefined && <p>{sub}</p>}
      {keys !== undefined && (center ? <div className="app-note__keys">{keys}</div> : keys)}
    </div>
  );
}

export function Fail({ name, sub, action, icon = 'alert' }: { name: ReactNode; sub?: ReactNode; action?: ReactNode; icon?: IconName }) {
  return (
    <div className="app-fail" role="alert">
      <span className="app-fail__lead" aria-hidden="true">
        <Icon name={icon} small />
      </span>
      <span className="app-fail__main">
        <span className="app-fail__name">{name}</span>
        {sub !== undefined && <span className="app-fail__sub">{sub}</span>}
      </span>
      {action}
    </div>
  );
}

export function Skel({ rows = 3, label = 'Loading' }: { rows?: number; label?: string }) {
  return (
    <ul className="app-skel" aria-busy="true" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <li key={i} aria-hidden="true">
          <span className="app-skel__lead" />
          <span className="app-skel__main">
            <span className="app-skel__bar" />
            <span className="app-skel__bar" />
          </span>
          <span className="app-skel__end" />
        </li>
      ))}
    </ul>
  );
}

export function Banner({ icon, title, words, actions }: { icon: IconName; title: ReactNode; words?: ReactNode; actions?: ReactNode }) {
  return (
    <section className="app-banner" role="status">
      <span className="app-banner__disc" aria-hidden="true">
        <Icon name={icon} />
      </span>
      <div className="app-banner__txt">
        <span className="app-head">{title}</span>
        {words !== undefined && <p>{words}</p>}
      </div>
      {actions !== undefined && <div className="app-banner__do">{actions}</div>}
    </section>
  );
}

export function GhostRows({ rows = 3 }: { rows?: number }) {
  return (
    <ul className="app-ghost" aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <li key={i}>
          <span className="app-ghost__lead" />
          <span className="app-ghost__main">
            <span className="app-ghost__bar" />
            <span className="app-ghost__bar" />
          </span>
          <span className="app-ghost__end" />
        </li>
      ))}
    </ul>
  );
}

export function EmptyPreview({ preview, words, action }: { preview: ReactNode; words: ReactNode; action?: ReactNode }) {
  return (
    <div className="app-preview">
      <div className="app-preview__ghost" aria-hidden="true">
        {preview}
      </div>
      <div className="app-preview__over">
        <p>{words}</p>
        {action}
      </div>
    </div>
  );
}
