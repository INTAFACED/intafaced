import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { Button } from '@intafaced/ui/lit';
import { safeReturnTo } from '../../app/navigation';
import type { CertificateState, LessonStatus } from './academy-lms';
import { academyLmsCopy as copy } from './academy-lms-copy';

export function ProgressMeter({ percent, label }: { percent: number; label: string }) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  return (
    <meter
      min={0}
      max={100}
      value={value}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-valuetext={`${value}%`}
      aria-label={label}
    />
  );
}

const statusKeys = { recorded: 'statusRecorded', pending: 'statusPending', open: 'statusOpen' } as const;

export function LessonStatusChip({ status }: { status: LessonStatus }) {
  const { Copy } = copy.useCopy();
  return (
    <span className="lt-chip" data-status={status}>
      <span className="lt-chip-mark" aria-hidden="true" />
      <Copy k={statusKeys[status]} />
    </span>
  );
}

const stateKeys = {
  earned: 'stateEarned',
  ready: 'stateReady',
  issuing: 'stateIssuing',
  revoked: 'stateRevoked',
  'in-progress': 'stateInProgress',
  'not-started': 'stateNotStarted',
} as const;

export function CertificateChip({ state }: { state: CertificateState }) {
  const { Copy } = copy.useCopy();
  return (
    <span className="lt-chip" data-status={state}>
      <span className="lt-chip-mark" aria-hidden="true" />
      <Copy k={stateKeys[state]} />
    </span>
  );
}

export function GuardedButton({
  reason,
  reasonId,
  children,
  tone = 'primary',
  ...props
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled'> & {
  reason: ReactNode | null;
  reasonId: string;
  tone?: 'primary' | 'secondary';
}) {
  return (
    <div className="lt-actions">
      <Button {...props} tone={tone} disabled={reason !== null} aria-describedby={reason !== null ? reasonId : undefined}>
        {children}
      </Button>
      {reason !== null && (
        <small id={reasonId} className="lt-muted">
          {reason}
        </small>
      )}
    </div>
  );
}

export function AcademySignIn() {
  const { Copy } = copy.useCopy();
  const here = safeReturnTo(location.pathname + location.search);
  return (
    <a className="lt-button lt-button-primary" href={`/login?redirect=${encodeURIComponent(here)}`}>
      <Copy k="publicSignIn" />
    </a>
  );
}
