import { useState } from 'react';
import { Key, Row, Rows } from '@intafaced/ui/app';
import { SUPPORT_EVENTS } from '@intafaced/contracts/support-customer-procedures';
import type { SupportTicketEvent } from '@intafaced/contracts/support';
import { useSession } from '../session';
import { useResource } from '../../shared/resource';
import { supportEventsCopy } from './support-events-copy';
import { usePreferences } from '../../shared/preferences';
import { AppRead } from './agents-room/app-parts';
import { whenWords } from './support-when';

export type SupportEvent = SupportTicketEvent;

const supportEventsAccepted =
  (ticketId: string, limit: number, ownerId: string) =>
  (rows: readonly SupportTicketEvent[]): boolean =>
    rows.length <= limit &&
    rows.every((row) => row.ticketId === ticketId && (row.actorRole !== 'user' || row.actorId === ownerId)) &&
    new Set(rows.map((row) => row.id)).size === rows.length &&
    rows.every((row, index) => index === 0 || row.sequence > rows[index - 1]!.sequence) &&
    rows.every((row) =>
      row.kind === 'status_changed'
        ? row.fromStatus !== null && row.toStatus !== null && row.fromStatus !== row.toStatus
        : row.fromStatus === null && row.toStatus === null,
    );

function hasSupportEventGap(rows: SupportEvent[]) {
  return rows.some((row, index) => row.sequence !== (index === 0 ? 1 : rows[index - 1]!.sequence + 1));
}

const DESK_NOTE = /^(assign:|unclaim$)/;

export function SupportEvents({ ticketId, ticketUpdatedAt }: { ticketId: string; ticketUpdatedAt: string }) {
  const { api, userId } = useSession();
  const { timeZone } = usePreferences();
  const { t } = supportEventsCopy.useCopy();
  const [limit, setLimit] = useState(50);
  const { resource, reload } = useResource(async (signal) => {
    if (!userId) return { ok: false, reason: 'unauthorized', message: t('signIn') };
    return api.call(SUPPORT_EVENTS, { ticketId, limit }, { signal, accept: supportEventsAccepted(ticketId, limit, userId) });
  }, `support-events:${userId}:${ticketId}:${ticketUpdatedAt}:${limit}`);
  const who = (event: SupportTicketEvent) => t(event.actorRole === 'operator' ? 'operator' : event.actorId === userId ? 'you' : 'user');

  return (
    <div className="app-box">
      <AppRead resource={resource} retry={reload} empty={t('empty')}>
        {(rows) => (
          <>
            {hasSupportEventGap(rows) && (
              <p className="app-label app-t2" role="status">
                {t('gap')}
              </p>
            )}
            <Rows label={t('history')}>
              {rows.map((event) => (
                <li key={event.id}>
                  <Row
                    name={
                      event.kind === 'status_changed' && event.fromStatus && event.toStatus
                        ? t('transition', { from: t(event.fromStatus), to: t(event.toStatus) })
                        : t(event.kind)
                    }
                    sub={
                      <>
                        {who(event)} · <time dateTime={event.occurredAt}>{whenWords(event.occurredAt, timeZone)}</time>
                        {event.note !== null && !DESK_NOTE.test(event.note) && <span lang="und"> · {event.note}</span>}
                      </>
                    }
                  />
                </li>
              ))}
            </Rows>
            {rows.length >= limit &&
              (limit < 500 ? (
                <Key variant="quiet" onClick={() => setLimit(Math.min(500, limit + 50))}>
                  {t('loadMore', { limit: Math.min(500, limit + 50) })}
                </Key>
              ) : (
                <p className="app-label app-t2">{t('cap')}</p>
              ))}
          </>
        )}
      </AppRead>
    </div>
  );
}
