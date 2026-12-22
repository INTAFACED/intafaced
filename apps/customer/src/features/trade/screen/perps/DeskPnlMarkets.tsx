import { useMemo, useState, type ReactNode } from 'react';
import { localeNumber } from '@intafaced/i18n/display';
import { Segmented } from '@intafaced/ui/lit';
import { Table, type Column } from '@intafaced/ui/lit/templates';
import type { VenueMarket, VenueUp } from '../../venue-api';
import { useAppProduct } from '@intafaced/ui/product';
import { ReadProblem, useVenueApi, VENUE_POLL_MS } from '../../venue/VenueKit';
import { useVenueRead } from '../../venue/shared-read';
import { useDeskTable, type DeskColumnKeys } from '../../venue/table-view';
import { fmtPrice, UNKNOWN } from '../../../../data';
import { useBalance, useDeskView } from '../futures/desk-view';
import { Explained } from '../futures/explained';
import { historyCopy } from '../futures/history-copy';
import { settledInOf } from '../futures/history-reads';
import { HISTORY_RANGES, rangeStart, type HistoryRange } from '../futures/history-model';
import { signOf } from '../futures/history-tables';
import { onDesk } from '../futures/signed';
import { signedMoney } from '../futures/signed-money';
import { VENUE_FILLS_KEPT } from './day-results';
import { pnlByMarket, type MarketPnl } from './pnl-by-market';
import { pnlCopy } from './pnl-copy';
import { HowCalculated } from './pnl-how';

const DAY_MS = 86_400_000;
const LOOK_BACK_MS = 7 * DAY_MS;
const FUNDING_WINDOW_MS = 90 * DAY_MS;
const POLL_MS = 60_000;

const SORT: DeskColumnKeys<MarketPnl> = {
  market: { type: 'text', value: (r) => r.symbol },
  trades: { type: 'decimal', value: (r) => String(r.trades) },
  won: { type: 'decimal', value: (r) => (r.won === null ? null : String(r.won)) },
  realised: { type: 'decimal', value: (r) => r.realised },
  fees: { type: 'decimal', value: (r) => r.fees },
  funding: { type: 'decimal', value: (r) => r.funding },
  net: { type: 'decimal', value: (r) => r.net },
};

export function MarketResults({
  status,
  owner,
  asset,
  perps,
  viewKeys,
}: {
  status: VenueUp;
  owner: string;
  asset: string | null;
  perps: readonly VenueMarket[];
  viewKeys: ReactNode;
}) {
  const { t } = pnlCopy.useCopy();
  const h = historyCopy.useCopy().t;
  const venue = useVenueApi();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const [range, setRange] = useState<HistoryRange>('30D');
  const since = useMemo(() => new Date(Date.now() - FUNDING_WINDOW_MS).toISOString(), []);
  const read = useVenueRead(
    (signal) =>
      asset === null
        ? Promise.resolve(null)
        : venue.fills(owner, new Date(rangeStart(range, Date.now()) - LOOK_BACK_MS).toISOString(), signal),
    asset === null ? null : `pnl-markets:${owner}:${range}`,
    POLL_MS,
  );
  const funding = useVenueRead((signal) => venue.fundingPayments(owner, since, signal), `funding:${owner}`, VENUE_POLL_MS);
  const paid = funding.data?.value ?? null;
  const fills = read.data;
  const seen = useMemo(
    () =>
      fills && asset !== null ? pnlByMarket(fills.value, paid, asset, rangeStart(range, Date.parse(fills.asOf)), settledInOf(perps)) : null,
    [fills, paid, asset, range, perps],
  );
  const rows = seen?.rows ?? [];
  const sorting = useDeskTable('pnl-markets', rows, SORT, true, { columnId: 'net', direction: 'desc' });
  const money = (value: string | null, signed: boolean) => {
    const text = fmtPrice(value, '0.01');
    return value === null ? UNKNOWN : shown(signed ? onDesk(signedMoney(value), text) : text);
  };
  const sum = (key: 'realised' | 'fees' | 'funding' | 'net', label: string, signed: boolean): Column<MarketPnl> => ({
    key,
    label,
    align: 'end',
    cell: (r) => <Explained words={r[key] === null ? t('Day unknown') : null}>{money(r[key], signed)}</Explained>,
    cellMarks: (r) => ({ 'data-cell': key, ...(signed && !hideBalances ? signOf(r[key]) : {}) }),
  });
  const total = seen?.total;
  const desktop = useAppProduct() === 'desktop';
  const how = t('Markets note', { asset: asset ?? UNKNOWN });
  const unread = paid === null ? h('Funding unread') : null;
  return (
    <div className="pdl" data-testid="perps-pnl-markets">
      <div className="pdl-bar">
        {viewKeys}
        <Segmented<HistoryRange>
          label={t('Pnl ranges')}
          value={range}
          onChange={setRange}
          options={HISTORY_RANGES.map((r) => ({ value: r, label: r, name: h(`Range ${r}`) }))}
        />
      </div>
      <ReadProblem failure={read.failure} venueName={status.venue.displayName} retry={read.reload} />
      {asset === null ? <p className="pdl-note">{t('Calendar no asset')}</p> : null}
      {asset !== null && !seen && !read.failure ? (
        <p className="pdl-note" role="status">
          {t('Reading')}
        </p>
      ) : null}
      {total && rows.length > 0 ? (
        <p className="pdl-figure lt-num" data-testid="perps-pnl-markets-total">
          <span className="lt-signed" data-direction={hideBalances ? 'flat' : (signOf(total.net ?? total.realised)['data-sign'] ?? 'flat')}>
            {money(total.net ?? total.realised, true)} {asset}
          </span>{' '}
          <small className="pdl-note">{t(total.net === null ? 'Markets before costs' : 'Markets after costs')}</small>
        </p>
      ) : null}
      {seen && desktop ? (
        <>
          {unread ? <p className="pdl-note">{unread}</p> : null}
          <HowCalculated>{how}</HowCalculated>
        </>
      ) : null}
      {seen ? (
        <div className="pd-blotter">
          <Table
            caption={t('Markets caption')}
            dense
            scroll
            {...sorting.tableProps}
            columns={sorting.columns([
              { key: 'market', label: t('Market'), cell: (r) => r.symbol },
              { key: 'trades', label: t('Markets trades'), align: 'end', cell: (r) => String(r.trades) },
              { key: 'won', label: t('Markets won'), align: 'end', cell: (r) => (r.won === null ? UNKNOWN : String(r.won)) },
              sum('realised', t('Markets realised'), true),
              sum('fees', h('Sum fees'), false),
              sum('funding', h('Funding'), true),
              sum('net', h('Net'), true),
            ])}
            rows={sorting.rows}
            rowKey={(r) => r.symbol}
            rowMarks={(r) => ({ 'data-symbol': r.symbol })}
            empty={t('Markets none')}
          />
        </div>
      ) : null}
      {fills && fills.value.length >= VENUE_FILLS_KEPT ? (
        <p className="pdl-note">{h('Fills kept', { limit: localeNumber(VENUE_FILLS_KEPT) })}</p>
      ) : null}
      {seen && !desktop ? (
        <p className="pdl-note">
          {how} {unread}
        </p>
      ) : null}
    </div>
  );
}
