import { useMemo } from 'react';
import { TRADE_STAFF_ACCESS_MINE } from '@intafaced/contracts/trade-staff-access-procedures';
import { type StaffAccessRow } from '@intafaced/contracts/staff-access';
import { defineCopy } from '../../shared/i18n';
import { useResource } from '../../shared/resource';
import { Button, Failure, Loading } from './security-parts';
import { useSession } from '../session';
import { dateTimeFormatter } from '@intafaced/i18n/display';

const copy = defineCopy('staff-access', {
  title: 'Staff access',
  lead: 'Each time our staff looked at or acted on your trading account, with who did it and when. Nothing here is hidden from you.',
  colAt: 'Time',
  colWhat: 'What was done',
  colWho: 'Staff member',
  colOn: 'On',
  kind_venue_orders_get: 'Looked up one of your routed orders',
  kind_venue_accounts_get: 'Looked at your venue account’s margin and its history',
  kind_venue_orders_list: 'Looked at the orders on your venue account',
  kind_orders_get: 'Looked up one of your orders',
  kind_orders_list: 'Listed your orders',
  kind_other: 'Staff action: {kind}',
  empty: 'No staff member has looked at or acted on your trading account.',
  refresh: 'Refresh',
  loading: 'Reading who accessed your account…',
  explain: 'Each row is one time our staff looked at or acted on your trading account, newest first, up to the latest 100.',
});

const STAFF_ACCESS_ROWS = 100;

type T = ReturnType<typeof copy.useCopy>['t'];

function kindWords(t: T, kind: string): string {
  if (kind === 'venue_orders.get') return t('kind_venue_orders_get');
  if (kind === 'venue_accounts.get') return t('kind_venue_accounts_get');
  if (kind === 'venue_orders.list') return t('kind_venue_orders_list');
  if (kind === 'orders.get') return t('kind_orders_get');
  if (kind === 'orders.list') return t('kind_orders_list');
  return t('kind_other', { kind });
}

export function StaffAccessPart() {
  const { t, requestedLocale } = copy.useCopy();
  const { api, userId } = useSession();
  const { resource, reload } = useResource(
    (signal) => api.call(TRADE_STAFF_ACCESS_MINE, { limit: STAFF_ACCESS_ROWS }, { signal }),
    `staff-access:${userId}`,
  );
  const when = useMemo(
    () => dateTimeFormatter({ dateStyle: 'medium', timeStyle: 'medium', timeZone: 'UTC' }, requestedLocale),
    [requestedLocale],
  );
  const rows: readonly StaffAccessRow[] | null = resource.status === 'ready' ? resource.data.rows : null;
  return (
    <section id="staff-access" className="app-safe" data-testid="staff-access" aria-label={t('title')}>
      <p className="app-label app-t2">{t('lead')}</p>
      <p className="app-label app-t2">{t('explain')}</p>
      {resource.status === 'loading' && <Loading label={t('loading')} />}
      {resource.status === 'failed' && <Failure result={resource.failure} retry={reload} />}
      {rows && rows.length === 0 && <p className="app-label app-t2">{t('empty')}</p>}
      {rows && rows.length > 0 && (
        <div className="app-wordtable app-wordtable--stack">
          <table className="app-table" aria-label={t('title')}>
            <thead>
              <tr>
                <th scope="col">{t('colAt')}</th>
                <th scope="col">{t('colWhat')}</th>
                <th scope="col">{t('colWho')}</th>
                <th scope="col">{t('colOn')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} data-testid="staff-access-row" data-access-id={row.id} data-kind={row.kind} data-object-id={row.objectId}>
                  <td>
                    <time dateTime={row.occurredAt}>{`${when.format(new Date(row.occurredAt))} UTC`}</time>
                  </td>
                  <td>{kindWords(t, row.kind)}</td>
                  <td data-testid="staff-access-operator">
                    <code lang="und">{row.operatorId}</code>
                  </td>
                  <td>
                    <code lang="und">{row.objectId}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Button tone="secondary" onClick={reload} disabled={resource.status === 'loading'}>
        {t('refresh')}
      </Button>
    </section>
  );
}
