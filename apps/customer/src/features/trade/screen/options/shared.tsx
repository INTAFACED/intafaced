import { useId, type ReactNode } from 'react';
import { StateBlock } from '@intafaced/ui/lit';
import { ListSelect, type KeyValueRow } from '@intafaced/ui/lit/templates';
import { UNKNOWN } from '../rooms/ui';
import { Refusal } from '../rooms/RoomNotices';
import { roomWords } from '../rooms/refusals';
import { optionsCopy } from './copy';

function loginHref(): string {
  return `/login?redirect=${encodeURIComponent(`${location.pathname}${location.search}`)}`;
}

export function RefusedRegion({ code, onRetry }: { code: string; onRetry?: () => void }): ReactNode {
  const { t } = optionsCopy.useCopy();
  if (code === 'auth.required')
    return (
      <StateBlock
        kind="refused"
        title={t('Sign in to see this')}
        body={t('Sign in reason')}
        action={{ label: t('Sign in'), href: loginHref() }}
      />
    );
  return <Refusal words={roomWords({ code })} onRetry={onRetry} />;
}

export function useFigure(): (text: string, paper: boolean | undefined) => string {
  const { t } = optionsCopy.useCopy();
  return (text, paper) => (paper && text !== UNKNOWN ? t('TEST figure', { value: text }) : text);
}

export interface KvItem {
  label: string;
  value: string | null;
  hint?: string;
  mono?: boolean;
}

export function kvRows(rows: readonly KvItem[]): KeyValueRow[] {
  return rows.map((r) => ({ label: r.label, value: r.value ?? UNKNOWN, note: r.hint, ltr: r.mono }));
}

export function PickField<V extends string>({
  label,
  value,
  options,
  onChange,
  size = 'md',
  className,
}: {
  label: string;
  value: V;
  options: ReadonlyArray<{ value: V; label: string }>;
  onChange: (value: V) => void;
  size?: 'sm' | 'md';
  className?: string;
}) {
  const id = useId();
  return (
    <div className="lt-field">
      <span id={`${id}-label`}>{label}</span>
      <ListSelect
        labelledBy={`${id}-label`}
        size={size}
        className={className}
        options={options}
        value={value}
        onChange={(next) => onChange(next as V)}
      />
    </div>
  );
}
