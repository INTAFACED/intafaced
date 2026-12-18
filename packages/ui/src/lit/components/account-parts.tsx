import * as React from 'react';
import { clsx } from 'clsx';
import { useHideBalances } from '../../components/numbers.js';
import { HIDDEN_MASK } from './b2-values.js';
import type { DataMarks } from './b2-table.js';

export function ActionRow({ className, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className={clsx('lt-action-row', className)} />;
}

export type ActionButtonProps = {
  icon: React.ReactNode;
  label: string;
  primary?: boolean;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
  'data-testid'?: string;
};

export function ActionButton({ icon, label, primary, href, onClick, disabled, 'data-testid': testId }: ActionButtonProps) {
  const inner = (
    <>
      <span className="lt-action-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="lt-action-label">{label}</span>
    </>
  );
  const marks = { className: 'lt-action', 'data-primary': primary || undefined, 'data-testid': testId };
  return href && !disabled ? (
    <a {...marks} href={href} onClick={onClick}>
      {inner}
    </a>
  ) : (
    <button {...marks} type="button" onClick={onClick} disabled={disabled}>
      {inner}
    </button>
  );
}

export function PanelSection({
  title,
  aside,
  className,
  children,
  ...rest
}: Omit<React.HTMLAttributes<HTMLElement>, 'title'> & { title?: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <section {...rest} className={clsx('lt-panel-section', className)}>
      {title !== undefined || aside !== undefined ? (
        <div className="lt-panel-section-head">
          {title !== undefined ? <h3 className="lt-panel-section-title">{title}</h3> : <span />}
          {aside}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function ProgressSegments({ total, done, label }: { total: number; done: number; label: string }) {
  return (
    <div className="lt-progress-segments" role="img" aria-label={label}>
      {Array.from({ length: total }, (_, i) => (
        <span key={i} data-done={i < done || undefined} />
      ))}
    </div>
  );
}

export type ActivityRowProps = {
  icon?: React.ReactNode;
  initials?: string;
  title: React.ReactNode;
  time: React.ReactNode;
  amount: string | null;
  direction: 'in' | 'out';
  detail?: React.ReactNode;
  href?: string;
  hidden?: boolean;
  marks?: { row?: DataMarks; title?: DataMarks; time?: DataMarks; amount?: DataMarks };
};

export function ActivityRow({ icon, initials, title, time, amount, direction, detail, href, hidden, marks }: ActivityRowProps) {
  const fromSwitch = useHideBalances();
  const masked = hidden ?? fromSwitch;
  const body = (
    <>
      <span className="lt-activity-face" aria-hidden="true">
        {icon ?? initials}
      </span>
      <span className="lt-activity-what">
        <span {...marks?.title} className="lt-activity-title">
          {title}
        </span>
        <span {...marks?.time} className="lt-activity-time">
          {time}
        </span>
      </span>
      <span className="lt-activity-amount">
        <span {...marks?.amount} className="lt-num" data-direction={direction} data-hidden={masked || undefined} dir="ltr">
          {masked ? HIDDEN_MASK : (amount ?? '—')}
        </span>
        {detail !== undefined ? <span className="lt-activity-detail">{detail}</span> : null}
      </span>
    </>
  );
  return (
    <li className="lt-activity">
      {href ? (
        <a {...marks?.row} href={href}>
          {body}
        </a>
      ) : (
        <div {...marks?.row}>{body}</div>
      )}
    </li>
  );
}

export function ActivityList({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <ul className="lt-activity-list" aria-label={label}>
      {children}
    </ul>
  );
}
