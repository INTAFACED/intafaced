import type { ReactNode } from 'react';
import type { DataStatus, TradeRefusal } from './data-status';
import { chartsCopy } from './copy';
import './data-status.css';

type Words = ReturnType<typeof chartsCopy.useCopy>['t'];

const CHIP_KEY = {
  live: 'Status live',
  delayed: 'Status delayed',
  end_of_day: 'Status end of day',
  stale: 'Status stale',
  down: 'Status down',
  halted: 'Status halted',
  not_open: 'Status not open',
  lifecycle_unavailable: 'Status lifecycle unavailable',
  book_unavailable: 'Status book unavailable',
  no_data: 'Status no data',
  class_unset: 'Status class unset',
  class_unread: 'Status class unread',
  threshold_unset: 'Status threshold unset',
  tick_unread: 'Status tick unread',
  loading: 'Status loading',
} as const;

function chipText(status: DataStatus, t: Words): string {
  const word = t(CHIP_KEY[status.chip]);
  const showsAge = ['live', 'delayed', 'stale', 'down', 'threshold_unset'].includes(status.chip);
  if (!showsAge) return word;
  if (status.chip === 'down' && status.feedStoppedAtMs !== null)
    return status.stoppedAgeSeconds === null
      ? `${word} · ${t('Status no age')}`
      : `${word} · ${t('Status tick age', { seconds: String(status.stoppedAgeSeconds) })}`;
  return status.ageSeconds === null
    ? `${word} · ${t('Status no age')}`
    : `${word} · ${t('Status age', { seconds: String(status.ageSeconds) })}`;
}

export function StatusChip({ status }: { status: DataStatus }) {
  const { t } = chartsCopy.useCopy();
  const text = chipText(status, t);
  const label = t('Status label', { status: text });
  const quiet = status.chip === 'class_unset';
  return (
    <span
      className="cw-status"
      role={quiet ? 'img' : undefined}
      data-testid="chart-status"
      data-status={status.chip}
      data-feed={status.feed}
      aria-label={label}
      title={quiet ? label : undefined}
    >
      <span className="cw-status-dot" aria-hidden="true" />
      {quiet ? null : text}
    </span>
  );
}

export function TestLabel({ status }: { status: DataStatus }) {
  const { t } = chartsCopy.useCopy();
  if (!status.test) return null;
  return (
    <span className="cw-test" data-testid="chart-test" title={t('Status test title')}>
      {t('Status test')}
    </span>
  );
}

export function StatusBanner({ status, format }: { status: DataStatus; format: (ms: number) => string }): ReactNode {
  const { t } = chartsCopy.useCopy();
  const tick = status.lastTradeMs === null ? t('Banner time unknown') : format(status.lastTradeMs);
  const since = status.stateSinceMs === null ? t('Banner time unknown') : format(status.stateSinceMs);
  let kind: string | null = null;
  let body = '';
  if (status.chip === 'halted') {
    kind = 'halted';
    body = t('Banner halted', { asOf: since });
  } else if (status.chip === 'not_open') {
    kind = 'not-open';
    body = t('Banner not open', { state: status.state ?? '', asOf: since });
  } else if (status.chip === 'lifecycle_unavailable') {
    kind = 'lifecycle';
    body = t('Banner lifecycle');
  } else if (status.chip === 'book_unavailable') {
    kind = 'book';
    body = t('Banner book');
  } else if (status.chip === 'down' && status.feedStoppedAtMs !== null) {
    kind = 'down';
    body = t('Banner feed stopped', { tick: format(status.feedStoppedAtMs) });
  } else if (status.chip === 'down') {
    kind = 'down';
    body = t('Banner down', { tick });
  } else if (status.chip === 'stale' && status.staleBy === 'age') {
    kind = 'stale';
    body = t('Banner stale age', { seconds: String(status.ageSeconds ?? 0), threshold: String(status.staleAgeSeconds ?? 0), tick });
  } else if (status.chip === 'stale') {
    kind = 'stale';
    body = t('Banner stale', { seconds: String(status.feedAgeSeconds ?? 0), tick });
  } else if (status.chip === 'delayed' && status.delayedBy === 'class' && status.ageSeconds === null) {
    kind = 'delayed';
    body = t('Banner delayed class no age');
  } else if (status.chip === 'delayed' && status.ageSeconds !== null) {
    kind = 'delayed';
    body = t(status.delayedBy === 'class' ? 'Banner delayed class' : 'Banner delayed', {
      seconds: String(status.ageSeconds),
      threshold: String(status.thresholdSeconds ?? 0),
      tick,
    });
  }
  if (kind === null) return null;
  return (
    <p className="cw-banner" role="status" data-testid="chart-banner" data-kind={kind}>
      {body}
    </p>
  );
}

export function SourceLine() {
  const { t } = chartsCopy.useCopy();
  return (
    <p className="cw-source" data-testid="chart-source">
      {t('Source line')}
    </p>
  );
}

export function refusalText(refusal: { code: TradeRefusal; state: string | null } | null, t: Words): string | null {
  if (refusal === null) return null;
  if (refusal.code === 'loading') return t('Refused loading');
  if (refusal.code === 'lifecycle_unavailable') return t('Refused lifecycle');
  if (refusal.code === 'book_unavailable') return t('Refused book');
  if (refusal.code === 'halted' || refusal.code === 'book_halted') return t('Refused halted');
  return t('Refused not open', { state: refusal.state ?? '' });
}
