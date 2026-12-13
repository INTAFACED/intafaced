import { useId, useState, type ReactNode } from 'react';
import { fractionDigits } from '../../../../data/decimal';
import { usePreferences } from '../../../../shared/preferences';
import { useEventListener, useWhenSet } from '../../../../shared/outside';
import { dayTime } from '../desk/time';
import { Refusal } from '../rooms/RoomNotices';
import { roomWords } from '../rooms/refusals';
import { readIds, type RoomKind } from '../rooms/store';
import { Button, StateBlock } from '@intafaced/ui/lit';
import { Dialog, KeyValue, ListSelect, type KeyValueRow } from '@intafaced/ui/lit/templates';
import { UNKNOWN, type Loadable } from '../rooms/ui';
import { execCopy } from './copy';

export const signInHref = (): string => `/login?redirect=${encodeURIComponent(`${location.pathname}${location.search}`)}`;

export const placesFor = (step: string | null | undefined): number => fractionDigits(step) ?? 8;

export function Gate<T>({
  load,
  rows = 3,
  children,
}: {
  load: Loadable<T>;
  rows?: number;
  children: (data: T, asOf: number) => ReactNode;
}) {
  const { t } = execCopy.useCopy();
  if (load.status === 'loading' || load.status === 'empty') return <StateBlock kind="loading" rows={rows} />;
  if (load.status === 'refused') {
    if (load.code === 'auth.required') return <SignInState />;
    return <Refusal words={roomWords({ code: load.code })} size="inline" />;
  }
  if (load.status === 'error')
    return <Refusal words={{ title: t('Could not load title'), body: t('Could not load body') }} onRetry={load.retry} size="inline" />;
  return <>{children(load.data, load.asOf)}</>;
}

export function SignInState() {
  const { t } = execCopy.useCopy();
  return (
    <StateBlock kind="refused" title={t('Sign in title')} body={t('Sign in reason')} action={{ label: t('Sign in'), href: signInHref() }} />
  );
}

export function Why({ children, code }: { children: ReactNode; code?: string }) {
  return (
    <p role="note" data-code={code} className="lt-note lt-note-warn">
      {children}
    </p>
  );
}

interface PickProps<V extends string> {
  label: string;
  value: V;
  options: ReadonlyArray<{ value: V; label: string }>;
  onChange: (value: V) => void;
  disabled?: boolean;
}

export function Pick<V extends string>({ label, value, options, onChange, disabled }: PickProps<V>) {
  return <ListSelect label={label} options={options} value={value} disabled={disabled} onChange={(next) => onChange(next as V)} />;
}

export function PickField<V extends string>({
  label,
  value,
  options,
  onChange,
  disabled,
  hint,
  error,
}: PickProps<V> & { hint?: string; error?: string }) {
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined;
  return (
    <div className="lt-field">
      <span id={`${id}-label`}>{label}</span>
      <ListSelect
        labelledBy={`${id}-label`}
        describedBy={describedBy}
        options={options}
        value={value}
        disabled={disabled}
        onChange={(next) => onChange(next as V)}
      />
      {hint ? <small id={`${id}-hint`}>{hint}</small> : null}
      {error ? (
        <small id={`${id}-error`} data-part="error" role="alert">
          {error}
        </small>
      ) : null}
    </div>
  );
}

export interface ConfirmRow {
  label: string;
  value: string | null;
  hint?: string;
  mono?: boolean;
}

export function kvRows(rows: readonly ConfirmRow[]): KeyValueRow[] {
  return rows.map((r) => ({ label: r.label, value: r.value ?? UNKNOWN, note: r.hint, ltr: r.mono }));
}

export function ConfirmDialog({
  open,
  title,
  description,
  rows,
  confirmLabel,
  busy = false,
  tone = 'primary',
  confirmDisabled = false,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  description: string;
  rows: readonly ConfirmRow[];
  children?: ReactNode;
  confirmLabel: string;
  busy?: boolean;
  tone?: 'primary' | 'secondary';
  confirmDisabled?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const { t } = execCopy.useCopy();
  if (!open) return null;
  const cancel = () => {
    if (!busy) onCancel();
  };
  return (
    <Dialog alert title={title} closeLabel={t('Close')} onClose={cancel}>
      <div className="lt-stack">
        <p className="lt-hint">{description}</p>
        <KeyValue rows={kvRows(rows)} />
        {children}
        <div className="lt-toolbar">
          <Button disabled={busy} onClick={cancel}>
            {t('Go back')}
          </Button>
          <Button tone={tone} busy={busy} disabled={confirmDisabled} autoFocus onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </div>
      </div>
    </Dialog>
  );
}

export function useWhen(): (value: string | number | null | undefined) => string | null {
  const { timeZone } = usePreferences();
  return (value) => {
    if (value === null || value === undefined) return null;
    const ms = typeof value === 'number' ? value : Date.parse(value);
    return Number.isNaN(ms) ? null : dayTime(ms, timeZone);
  };
}

export function useStoredIds(kind: RoomKind, userId: string | null): string[] {
  const [ids, setIds] = useState(() => readIds(kind, userId));
  const sync = () => setIds(readIds(kind, userId));
  useEventListener(window, 'trade-room-ids-change', sync);
  useEventListener(window, 'storage', sync);
  useWhenSet(`${kind}|${userId ?? ''}`, sync);
  return ids;
}
