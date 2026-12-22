import { useRef } from 'react';
import { Key, Pairs, Pane, PaneEmpty, Sparkline, type Pair } from '@intafaced/ui/app';
import { ZERO, add, dec, str, sub, times } from '../../../data/decimal';
import { num } from '../../../data/figures';
import { marketName } from '../../../data/market-name';
import { chartValue } from '../../../shared/chart-value';
import { usePolled } from '../../protocol';
import { VENUE_POLL_MS } from '../venue/poll';
import { useVenueApi } from '../venue/VenueKit';
import type { VenueFill, VenueFundingPayment, VenuePosition } from '../venue-api';
import { Amount, Meter, Percent, trendOf } from '../screen/records/figures';
import { notional } from '../positions/positions-math';
import { shareOf, sumOfText } from '../positions/risk-math';
import { accountRecordsCopy } from './account-records-copy';

const WEEK_MS = 7 * 24 * 3_600_000;

type Where = { owner: string; venueId: string | undefined; venueName: string };

const first = <T,>(list: readonly T[]) => list[0] ?? null;
const last = <T,>(list: readonly T[]) => list[list.length - 1] ?? null;

function difference(from: string | null | undefined, to: string | null | undefined): string | null {
  const a = dec(from);
  const b = dec(to);
  return a === null || b === null ? null : str(sub(b, a));
}

/** External: The trading account's value over 30 days as the venue reports it, and what trading added in that time. */
export function AccountValuePane({ owner, venueId, venueName }: Where) {
  const { t } = accountRecordsCopy.useCopy();
  const api = useVenueApi();
  const read = usePolled(
    (signal) => api.accountHistory(owner, 'month', signal, venueId),
    `account-value:${owner}:${venueId ?? ''}`,
    VENUE_POLL_MS,
  );
  const history = read.data?.value ?? null;
  const points = history?.accountValue.known ? history.accountValue.value : null;
  const pnl = history?.pnl.known ? history.pnl.value : null;
  const start = points ? (first(points)?.value ?? null) : null;
  const end = points ? (last(points)?.value ?? null) : null;
  const change = difference(start, end);
  const result = pnl ? difference(first(pnl)?.value, last(pnl)?.value) : null;
  const items: Pair[] = [
    { key: 'start', label: t('valueStart'), value: <Amount value={start} asset={history?.asset} /> },
    { key: 'end', label: t('valueNow'), value: <Amount value={end} asset={history?.asset} /> },
    {
      key: 'change',
      label: t('valueChange'),
      value:
        change === null ? (
          <Amount value={null} />
        ) : (
          <>
            <Amount value={change} asset="" signed /> <Percent value={shareOf(change, start)} signed />
          </>
        ),
      trend: trendOf(change),
    },
    { key: 'result', label: t('valueResult'), value: <Amount value={result} asset="" signed />, trend: trendOf(result) },
  ];
  return (
    <Pane title={t('valueTitle')} sub={t('valueSub')} level={2} testId="account-value">
      {read.failure && !read.data ? (
        <PaneEmpty>{t('valueUnread')}</PaneEmpty>
      ) : !history ? (
        <PaneEmpty>{t('reading')}</PaneEmpty>
      ) : points && points.length > 1 ? (
        <>
          <div className="rec-value-line">
            <Sparkline
              points={points.map((p) => p.value)}
              times={points.map((p) => Date.parse(p.at))}
              trend={trendOf(change) ?? 'flat'}
              chartValue={chartValue}
            />
          </div>
          <Pairs items={items} />
        </>
      ) : (
        <PaneEmpty>{t('valueNone', { venue: venueName })}</PaneEmpty>
      )}
    </Pane>
  );
}

/** External: The open positions this trading account carries, each with its notional, margin and unrealised result. */
export function AccountPositionsPane({ owner, venueId }: Where) {
  const { t } = accountRecordsCopy.useCopy();
  const api = useVenueApi();
  const read = usePolled(
    (signal) => api.positions(owner, signal, { venueId }),
    `account-positions:${owner}:${venueId ?? ''}`,
    VENUE_POLL_MS,
  );
  const positions: readonly VenuePosition[] | null = read.data?.value ?? null;
  const gross = positions ? sumOfText(positions.map(notional)) : null;
  return (
    <Pane
      title={t('posTitle')}
      count={positions ? num.count(positions.length) : undefined}
      level={2}
      testId="account-positions"
      tools={
        <Key variant="quiet" href="/trade/positions">
          {t('posAll')}
        </Key>
      }
    >
      {read.failure && !read.data ? (
        <PaneEmpty>{t('posUnread')}</PaneEmpty>
      ) : positions === null ? (
        <PaneEmpty>{t('reading')}</PaneEmpty>
      ) : positions.length === 0 ? (
        <PaneEmpty>{t('posNone')}</PaneEmpty>
      ) : (
        <>
          <ul className="rec-list" aria-label={t('posTitle')}>
            {positions.map((p) => (
              <li key={p.symbol} data-side={p.side}>
                <span className="rec-list-name">
                  {marketName(p.symbol)} <small>{t(p.side === 'long' ? 'posLong' : 'posShort')}</small>
                </span>
                <Meter value={shareOf(notional(p), gross)} tone={p.side === 'short' ? 'warn' : undefined} />
                <span className="rec-list-figure" data-trend={trendOf(p.unrealisedPnl)}>
                  <Amount value={p.unrealisedPnl} asset="" signed />
                </span>
              </li>
            ))}
          </ul>
          <Pairs
            items={[
              { key: 'notional', label: t('posNotional'), value: <Amount value={gross} asset="" /> },
              { key: 'margin', label: t('posMargin'), value: <Amount value={sumOfText(positions.map((p) => p.margin))} asset="" /> },
              {
                key: 'unrealised',
                label: t('posUnrealised'),
                value: <Amount value={sumOfText(positions.map((p) => p.unrealisedPnl))} asset="" signed />,
                trend: trendOf(sumOfText(positions.map((p) => p.unrealisedPnl))),
                kind: 'total',
              },
            ]}
          />
        </>
      )}
    </Pane>
  );
}

function feesOf(fills: readonly VenueFill[], pick: (f: VenueFill) => string | null): string | null {
  return fills.every((f) => f.feeAsset === fills[0]?.feeAsset) ? sumOfText(fills.map(pick)) : null;
}

function tradedOf(fills: readonly VenueFill[]): string | null {
  let total = ZERO;
  for (const f of fills) {
    const price = dec(f.price);
    const amount = dec(f.amount);
    if (price === null || amount === null) return null;
    total = add(total, times(price, amount));
  }
  return str(total);
}

function realisedOf(fills: readonly VenueFill[]): string | null {
  return sumOfText(fills.map((f) => f.realisedPnl));
}

function fundingOf(payments: readonly VenueFundingPayment[] | null): string | null {
  return payments === null ? null : sumOfText(payments.map((p) => p.amount));
}

/** External: What trading on this account cost and returned over the last seven days: funding, fees, fills and what they realised. */
export function AccountCostsPane({ owner, venueId }: Where) {
  const { t } = accountRecordsCopy.useCopy();
  const api = useVenueApi();
  const since = useRef(new Date(Date.now() - WEEK_MS).toISOString()).current;
  const fills = usePolled((signal) => api.fills(owner, since, signal, { venueId }), `account-fills:${owner}:${venueId ?? ''}`, 60_000);
  const funding = usePolled(
    (signal) => api.fundingPayments(owner, since, signal, venueId),
    `account-funding:${owner}:${venueId ?? ''}`,
    60_000,
  );
  const rows = fills.data?.value ?? null;
  const payments = funding.data?.value ?? null;
  const paid = payments && payments.every((p) => p.asset === payments[0]?.asset) ? fundingOf(payments) : null;
  const feeAsset = rows?.[0]?.feeAsset ?? '';
  const realised = rows ? realisedOf(rows) : null;
  const items: Pair[] = [
    {
      key: 'funding',
      label: t('costFunding'),
      value: <Amount value={paid} asset={payments?.[0]?.asset ?? ''} signed />,
      trend: trendOf(paid),
    },
    { key: 'fees', label: t('costFees'), value: <Amount value={rows ? feesOf(rows, (f) => f.venueFee) : null} asset={feeAsset} /> },
    { key: 'builder', label: t('costBuilder'), value: <Amount value={rows ? feesOf(rows, (f) => f.builderFee) : null} asset={feeAsset} /> },
    { key: 'fills', label: t('costFills'), value: rows ? num.count(rows.length) : <Amount value={null} /> },
    { key: 'traded', label: t('costTraded'), value: <Amount value={rows ? tradedOf(rows) : null} asset="" /> },
    {
      key: 'realised',
      label: t('costRealised'),
      value: <Amount value={realised} asset="" signed />,
      trend: trendOf(realised),
      kind: 'total',
    },
  ];
  return (
    <Pane title={t('costTitle')} sub={t('costSub')} level={2} testId="account-costs">
      <Pairs items={items} />
    </Pane>
  );
}
