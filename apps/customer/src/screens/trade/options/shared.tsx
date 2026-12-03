import { useId, type ReactNode } from 'react';
import { StateBlock } from '@intafaced/ui/lit';
import { ListSelect, type KeyValueRow } from '@intafaced/ui/lit/templates';
import { UNKNOWN } from '../rooms/ui';
import { Refusal } from '../rooms/RoomNotices';
import { roomWords } from '../rooms/refusals';
import { optionsCopy } from './copy';

/** Where a signed-out person is sent to carry on with this room. */
export function loginHref(): string {
  return `/login?redirect=${encodeURIComponent(`${location.pathname}${location.search}`)}`;
}

/** A refused read: the sign-in prompt when the person is signed out, otherwise the typed refusal in plain words. */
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

/** A figure as the person reads it: a paper contract's says TEST, an unknown one keeps its dash. */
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

/** Label and value rows for the kit's `KeyValue`: an unknown value keeps the dash, a hint is the row's note. */
export function kvRows(rows: readonly KvItem[]): KeyValueRow[] {
  return rows.map((r) => ({ label: r.label, value: r.value ?? UNKNOWN, note: r.hint, ltr: r.mono }));
}

/** A pick list in a form: its words above it name it, its hint and its problem below it describe it. */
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
