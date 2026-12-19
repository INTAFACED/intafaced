import { Icon, Rows, StatusWord, Table, type TableColumn, OnlyOn } from '@intafaced/ui/app';
import { refusalCopy, num } from '../../../../data';
import type { ConvertHistoryRow } from '../../tool-api';
import { usePreferences } from '../../../../shared/preferences';
import { dayTime } from '../desk/time';
import { DrawnIcon, SheetLine, SheetState } from '../sheet-parts';
import { convertCopy } from './copy';
import { recentAt } from './recent';
import { useRecentConversions } from './use-recent';

const ACTIVITY_HREF = '/money/activity?tab=all';

const TONE = { settled: 'done', accepted: 'waiting', refused: 'plain', unknown: 'waiting', quoted: 'plain', expired: 'plain' } as const;

export function RecentConversions() {
  const { t } = convertCopy.useCopy();
  const { timeZone } = usePreferences();
  const recent = useRecentConversions();

  const statusWord = (row: ConvertHistoryRow): string =>
    row.lifecycle === 'settled'
      ? t('Settled')
      : row.lifecycle === 'accepted'
        ? t('Recent accepted')
        : row.lifecycle === 'refused'
          ? t('Recent refused')
          : t('Recent unknown');
  const state = (row: ConvertHistoryRow) => <StatusWord tone={TONE[row.lifecycle]}>{statusWord(row)}</StatusWord>;
  const paid = (row: ConvertHistoryRow) => `${num.exact(row.inAmount)} ${row.inAsset}`;
  const received = (row: ConvertHistoryRow) => `${num.exact(row.outAmount)} ${row.outAsset}`;
  const when = (row: ConvertHistoryRow) => dayTime(Date.parse(recentAt(row)), timeZone);

  type Col = 'time' | 'paid' | 'received' | 'status';
  const columns: TableColumn<Col>[] = [
    { id: 'time', label: t('Time'), start: true },
    { id: 'paid', label: t('You paid') },
    { id: 'received', label: t('You received') },
    { id: 'status', label: t('Status') },
  ];

  const refused = recent.status === 'refused' ? refusalCopy(recent.code) : null;
  const rows = recent.status === 'ready' ? recent.rows : [];

  return (
    <section className="app-panel" aria-labelledby="cvt-recent-title" data-testid="cvt-recent">
      <div className="app-panel__head">
        <h2 className="app-head" id="cvt-recent-title">
          {t('Recent conversions')}
          <span className="app-panel__count">{t('Recent subtitle')}</span>
        </h2>
        <a className="app-link" href={ACTIVITY_HREF}>
          {t('View activity')}
          <Icon name="chev" small />
        </a>
      </div>
      {refused ? (
        <div className="app-panel__tools">
          <SheetState
            kind="refused"
            title={refused.title}
            body={refused.body}
            code={refused.reference}
            action={refused.action ? { label: refused.action.label, href: refused.action.href } : undefined}
          />
        </div>
      ) : recent.status === 'error' ? (
        <div className="app-panel__tools">
          <SheetState kind="error" title={t('Recent error title')} onRetry={recent.retry} retryLabel={t('Retry')} />
        </div>
      ) : recent.status === 'loading' ? (
        <SheetState kind="loading" rows={3} label={t('Recent label')} />
      ) : rows.length === 0 ? (
        <SheetState kind="empty" title={t('Recent empty title')} body={t('Recent empty body')} />
      ) : (
        <>
          <OnlyOn on="phone">
            <div>
              <Rows label={t('Recent label')}>
                {rows.map((row) => (
                  <li key={row.quoteId}>
                    <a className="app-row" href={ACTIVITY_HREF}>
                      <span className="app-row__lead">
                        <DrawnIcon name="flip" />
                      </span>
                      <span className="app-row__main">
                        <span className="app-row__name">
                          {t('You paid')} {paid(row)}
                        </span>
                        <span className="app-row__sub">{when(row)}</span>
                      </span>
                      <span className="app-row__end">
                        <span className="app-row__value app-num">{received(row)}</span>
                        <span className="app-row__note">{state(row)}</span>
                      </span>
                    </a>
                  </li>
                ))}
              </Rows>
            </div>
          </OnlyOn>
          <OnlyOn on="desktop">
            <div>
              <Table
                label={t('Recent label')}
                columns={columns}
                rows={rows.map((row) => ({
                  id: row.quoteId,
                  cells: {
                    time: <span className="app-t2">{when(row)}</span>,
                    paid: paid(row),
                    received: received(row),
                    status: state(row),
                  },
                }))}
              />
            </div>
          </OnlyOn>
        </>
      )}
      {recent.status === 'ready' && recent.more ? <SheetLine>{t('Recent more')}</SheetLine> : null}
    </section>
  );
}
