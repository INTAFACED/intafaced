import { type ReactNode } from 'react';
import { StateBlock } from '@intafaced/ui/lit';
import { type KeyValueRow } from '@intafaced/ui/lit/templates';
import { UNKNOWN } from '../rooms/ui';
import { Refusal } from '../rooms/RoomNotices';
import { roomWords } from '../rooms/refusals';
import { optionsCopy } from './copy';
import type { Refused } from '../../../../data';

function loginHref(): string {
  return `/login?redirect=${encodeURIComponent(`${location.pathname}${location.search}`)}`;
}

export function RefusedRegion({ refusal, onRetry }: { refusal: Refused; onRetry?: () => void }): ReactNode {
  const { t } = optionsCopy.useCopy();
  if (refusal.code === 'auth.required')
    return (
      <StateBlock
        kind="refused"
        title={t('Sign in to see this')}
        body={t('Sign in reason')}
        action={{ label: t('Sign in'), href: loginHref() }}
      />
    );
  return <Refusal words={roomWords(refusal)} onRetry={onRetry} />;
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
