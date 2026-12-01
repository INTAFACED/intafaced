import { useMemo, type ReactNode } from 'react';
import { StatusNote } from '@intafaced/ui/lit';
import { createPersonalPayApi, fmtAmount, useSession, type PersonalPayApi } from './deps';
import { sourcesFrom, type Source } from './send-model';
import { keyOf } from '../../shared/object-key';
import { useReadFor } from '../../shared/read-for';

/** Why a journey cannot run, in plain words, always on screen. */
export function Reason({ title, children }: { title: string; children: ReactNode }) {
  return (
    <StatusNote title={title} data-testid="pay-reason">
      {children}
    </StatusNote>
  );
}

/** The steps of a journey, numbered, so a customer can see the whole path before it is connected. */
export function Steps({ items }: { items: readonly string[] }) {
  return (
    <ol className="lt-steps" data-testid="pay-steps">
      {items.map((label) => (
        <li key={label} className="lt-step">
          <span className="lt-step-dot" aria-hidden="true" />
          <span>{label}</span>
        </li>
      ))}
    </ol>
  );
}

/** The customer's own balances they could pay from. Real reads; nothing is made up while loading or on a failure. */
export function useSources(): { pay: PersonalPayApi; sources: Source[]; state: 'loading' | 'error' | 'ready' } {
  const { api, userId } = useSession();
  const pay = useMemo(() => createPersonalPayApi(api, userId), [api, userId]);
  // The balances of the person signed in now; a renewed sign-in reads them again while the last answer stays.
  const read = useReadFor(`${userId}`, keyOf(pay), async (signal) => {
    const result = await pay.spaces(signal);
    return result.ok ? sourcesFrom(result.data, Date.now()) : ('error' as const);
  });
  const mine = read ? read.value : null;
  return { pay, sources: Array.isArray(mine) ? mine : [], state: mine === null ? 'loading' : mine === 'error' ? 'error' : 'ready' };
}

export const sourceLabel = (row: Source) =>
  `${row.name ? `${row.asset} · ${row.name}` : row.asset} · ${fmtAmount(row.balance, { places: 8, round: 'down' })}`;
