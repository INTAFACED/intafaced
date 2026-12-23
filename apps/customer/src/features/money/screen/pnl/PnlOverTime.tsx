import { useMemo } from 'react';
import { useHeldBy, useTimeOf } from '../../../../shared/held';
import { Skel } from '@intafaced/ui/app';
import { moneyCopy } from '../copy';
import { refusalCopy, num } from '../deps';
import { usePnlOverTime } from '../pnl-source';
import {
  BREAKDOWNS,
  BREAKDOWN_MAX_DAYS,
  breakdownFromQuery,
  marketKey,
  missingOf,
  pnlLinePoints,
  offsetMinutes,
  rangeFromQuery,
  rangeKey,
  resolveRange,
  type Breakdown,
  type PnlLineOf,
  type PnlOverTime,
} from '../pnl-time-model';
import { partsThatAddUp } from '../cents';
import { Amount, Card, ErrorNote, Pressed, TableBox } from './parts';
import { INTERVAL_COPY, RangePicker, TimeLine, go } from './time-line';
import { stamp } from '../../../../shared/time';
import { usePreferences } from '../../../../shared/preferences';

type Copy = ReturnType<typeof moneyCopy.useCopy>;

const MISSING_COPY: Record<PnlOverTime['points'][number]['missing'][number]['reason'], 'Missing no price' | 'Missing cost unknown'> = {
  no_price: 'Missing no price',
  cost_unknown: 'Missing cost unknown',
};

const BREAKDOWN_COPY: Record<Breakdown, 'Breakdown asset' | 'Breakdown market' | 'Breakdown day'> = {
  asset: 'Breakdown asset',
  market: 'Breakdown market',
  day: 'Breakdown day',
};

const RANGE_REFUSAL: Record<string, 'Pnl range refused' | 'Pnl range too long' | 'Pnl prices unavailable' | 'Pnl mismatch'> = {
  'tax.pnl_range_invalid': 'Pnl range refused',
  'tax.pnl_range_too_long': 'Pnl range too long',
  'tax.pnl_prices_unavailable': 'Pnl prices unavailable',
  'tax.pnl_breakdown_mismatch': 'Pnl mismatch',
};

function usdText(value: string | null, copy: Copy): string {
  return value === null ? copy.t('Not known') : num.moneyChange(value);
}

function PnlLine({ data, line, hidden, copy }: { data: PnlOverTime; line: PnlLineOf; hidden: boolean; copy: Copy }) {
  const { timeZone } = usePreferences();
  const points = useMemo(() => pnlLinePoints(data.points, line), [data.points, line]);
  return (
    <TimeLine
      interval={data.interval}
      points={points}
      from={data.from}
      to={data.to}
      label={copy.t('Pnl chart label', { from: stamp(data.from, timeZone), to: stamp(data.to, timeZone) })}
      chart="pnl-cumulative"
      signed
      hidden={hidden}
      copy={copy}
    />
  );
}

function MissingNote({ data, copy }: { data: PnlOverTime; copy: Copy }) {
  const { t } = copy;
  const missing = missingOf(data.points);
  if (missing.count === 0) return null;
  return (
    <div data-testid="money-note" data-label="pnl-missing" data-count={missing.count}>
      <p className="app-pline">{t('Pnl missing points', { count: String(missing.count) })}</p>
      <ul className="app-pnl-list">
        {missing.coins.map((item) => (
          <li key={`${item.assetId}|${item.reason}`} data-asset={item.assetId} data-reason={item.reason}>
            {t(MISSING_COPY[item.reason], { asset: item.assetId })}
          </li>
        ))}
      </ul>
    </div>
  );
}

function PointRows({ data, hidden, copy }: { data: PnlOverTime; hidden: boolean; copy: Copy }) {
  const { t } = copy;
  const { timeZone } = usePreferences();
  const cents = useMemo(() => data.points.map((p) => partsThatAddUp(p.totalUsd, [p.realizedUsd, p.unrealizedUsd])), [data.points]);
  return (
    <details className="app-pnl-points">
      <summary>{t('Pnl points table')}</summary>
      <TableBox>
        <table data-testid="money-table" className="app-table" aria-label={t('Pnl points table')}>
          <thead>
            <tr>
              <th scope="col">{t('Pnl point time')}</th>
              <th scope="col" data-align="end">
                {t('Realised')}
              </th>
              <th scope="col" data-align="end">
                {t('Unrealised')}
              </th>
              <th scope="col" data-align="end">
                {t('Pnl point total')}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.points.map((point, i) => (
              <tr
                key={point.at}
                data-point={point.at}
                data-usd={hidden ? undefined : (point.totalUsd ?? 'missing')}
                data-realized={hidden ? undefined : (point.realizedUsd ?? 'unknown')}
                data-unrealized={hidden ? undefined : (point.unrealizedUsd ?? 'unknown')}
              >
                <th scope="row">{stamp(point.at, timeZone)}</th>
                <td data-label={t('Realised')} data-align="end">
                  <Amount value={usdText(cents[i]?.[0] ?? null, copy)} hidden={hidden} />
                </td>
                <td data-label={t('Unrealised')} data-align="end">
                  <Amount value={usdText(cents[i]?.[1] ?? null, copy)} hidden={hidden} />
                </td>
                <td data-label={t('Pnl point total')} data-align="end">
                  {point.totalUsd === null ? t('Pnl point missing') : <Amount value={usdText(point.totalUsd, copy)} hidden={hidden} />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </TableBox>
    </details>
  );
}

function rowLabel(by: Breakdown, key: string, copy: Copy): string {
  if (by !== 'market') return key;
  const market = marketKey(key);
  if (market.kind === 'held') return copy.t('Breakdown held');
  if (market.kind === 'moved') return copy.t('Breakdown moved', { asset: market.assetId });
  if (market.kind === 'swap') return copy.t('Breakdown swap', { asset: market.assetId });
  return market.market;
}

function BreakdownCard({
  data,
  search,
  hidden,
  copy,
  perps,
}: {
  data: PnlOverTime;
  search: string;
  hidden: boolean;
  copy: Copy;
  perps: PerpsBeside;
}) {
  const { t } = copy;
  const by = breakdownFromQuery(search);
  const rows = by === 'asset' ? data.byAsset : by === 'market' ? data.byMarket : data.byDay;
  const cents =
    rows === null
      ? []
      : partsThatAddUp(
          data.periodUsd,
          rows.map((row) => row.usd),
        );
  const choose = (next: Breakdown) => {
    const params = new URLSearchParams(search);
    if (next === 'asset') params.delete('by');
    else params.set('by', next);
    go(params.toString());
  };
  const offset = data.utcOffsetMinutes;
  const zone = `${offset < 0 ? '-' : '+'}${String(Math.floor(Math.abs(offset) / 60)).padStart(2, '0')}:${String(Math.abs(offset) % 60).padStart(2, '0')}`;
  return (
    <Card label={t('Pnl breakdown')}>
      <div className="app-pnl-row">
        <Pressed
          label={t('Pnl breakdown by')}
          options={BREAKDOWNS}
          value={by}
          words={(option) => t(BREAKDOWN_COPY[option])}
          onChoose={choose}
        />
      </div>
      <div className="app-pfig">
        <div data-testid="money-label" className="app-label app-t2">
          <span>{t('Breakdown period')}</span>
        </div>
        <p
          data-testid="money-total"
          className="app-head app-num"
          data-figure="period"
          data-usd={hidden ? undefined : (data.periodUsd ?? 'unknown')}
        >
          <Amount value={usdText(data.periodUsd, copy)} hidden={hidden} />
        </p>
      </div>
      {rows === null ? (
        <p data-testid="money-note" className="app-pline" data-label="days-too-many">
          {t('Breakdown days too many', { max: String(BREAKDOWN_MAX_DAYS) })}
        </p>
      ) : rows.length === 0 ? (
        <p data-testid="money-note" className="app-pline">
          {t('Breakdown empty')}
        </p>
      ) : (
        <TableBox>
          <table data-testid="money-table" className="app-table" data-breakdown={by}>
            <thead>
              <tr>
                <th scope="col">{t(BREAKDOWN_COPY[by])}</th>
                <th scope="col" data-align="end">
                  {t('Pnl point total')}
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={row.key} data-key={row.key} data-usd={hidden ? undefined : (row.usd ?? 'unknown')}>
                  <th scope="row">{rowLabel(by, row.key, copy)}</th>
                  <td data-label={t('Pnl point total')} data-align="end">
                    <Amount value={usdText(cents[i] ?? null, copy)} hidden={hidden} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableBox>
      )}
      <p data-testid="money-note" className="app-pline" data-figure="period-fees">
        {data.feesUsd === null ? (
          t('Breakdown fees unknown')
        ) : (
          <>
            {t('Breakdown fees')} <Amount value={num.money(data.feesUsd)} hidden={hidden} />
          </>
        )}
      </p>
      {rows !== null && rows.some((row) => row.usd === null) ? (
        <p data-testid="money-note" className="app-pline" data-label="rows-incomplete">
          {t('Breakdown rows incomplete')}
        </p>
      ) : null}
      <p data-testid="money-note" className="app-pline">
        {t('Breakdown rule')}
      </p>
      {perps === 'none' ? null : (
        <p data-testid="money-note" className="app-pline" data-perps="not-in-breakdown">
          {t('Breakdown coins only')}
        </p>
      )}
      {by === 'day' ? (
        <p data-testid="money-note" className="app-pline">
          {t('Pnl days in zone', { zone: `UTC${zone}` })}
        </p>
      ) : null}
    </Card>
  );
}

export interface PnlTime {
  readonly ask: ReturnType<typeof rangeFromQuery>;
  readonly range: ReturnType<typeof resolveRange>;
  readonly offset: number;
  readonly result: ReturnType<typeof usePnlOverTime>;
}

export function usePnlTime(first: string | null, search: string): PnlTime {
  const { timeZone } = usePreferences();
  const offset = useMemo(() => offsetMinutes(timeZone, Date.now()), [timeZone]);
  const parsed = rangeFromQuery(search);
  const askKey = rangeKey(parsed);
  const ask = useHeldBy(parsed, askKey);
  const now = useTimeOf(ask, offset);
  const range = useMemo(() => resolveRange(ask, now, offset, first), [ask, now, offset, first]);
  const result = usePnlOverTime(range === null ? null : { ...range, utcOffsetMinutes: offset });
  return { ask, range, offset, result };
}

/** Whether perpetuals sit beside the coins the line follows, or are all there is. */
export type PerpsBeside = 'none' | 'some' | 'only';

export function PnlTimePart({
  time,
  search,
  hidden,
  perps,
  pane,
}: {
  time: PnlTime;
  search: string;
  hidden: boolean;
  perps: PerpsBeside;
  pane?: { title: string; line: PnlLineOf };
}) {
  const copy = moneyCopy.useCopy();
  const { t } = copy;
  const { ask, range, result, offset } = time;

  let body;
  if (ask.kind === 'invalid') {
    body = (
      <p data-testid="money-note" className="app-pline">
        {t('Range invalid')}
      </p>
    );
  } else if (perps === 'only') {
    body = null;
  } else if (range === null || result.status === 'empty') {
    body = (
      <p data-testid="money-note" className="app-pline">
        {t('Range nothing yet')}
      </p>
    );
  } else if (result.status === 'loading') {
    body = <Skel rows={2} label={t('Pnl over time')} />;
  } else if (result.status === 'error') {
    body = <ErrorNote title={t('Pnl over time unreadable')} onRetry={result.retry} retryLabel={t('Try again')} />;
  } else if (result.status === 'refused') {
    const own = RANGE_REFUSAL[result.code];
    const words = refusalCopy(result.code, result);
    body = (
      <p data-testid="money-note" className="app-pline" data-refused={result.code}>
        {own ? t(own) : `${words.title}. ${words.body ?? ''}`} {words.reference ?? ''}
      </p>
    );
  } else {
    const data = result.data;
    body = (
      <>
        <PnlLine key={search} data={data} line={pane?.line ?? 'total'} hidden={hidden} copy={copy} />
        <MissingNote data={data} copy={copy} />
        <p data-testid="money-note" className="app-pline" data-interval={data.interval}>
          {t(INTERVAL_COPY[data.interval])}
        </p>
        {!hidden && <PointRows data={data} hidden={hidden} copy={copy} />}
      </>
    );
  }

  const coinsOnly =
    perps === 'none' ? null : (
      <p data-testid="money-note" className="app-pline" data-perps="not-in-line">
        {t('Pnl over time coins only')}
      </p>
    );

  if (pane !== undefined)
    return (
      <section className="ws-pane pnl-time" aria-label={t('Pnl over time')}>
        <header className="ws-head">
          <h2 className="app-head">{pane.title}</h2>
          <RangePicker key={search} search={search} offset={offset} copy={copy} />
        </header>
        <div className="ws-body">
          {body}
          {coinsOnly}
        </div>
      </section>
    );

  return (
    <section className="app-pnl-time" aria-label={t('Pnl over time')}>
      <RangePicker key={search} search={search} offset={offset} copy={copy} />
      {body}
      <p data-testid="money-note" className="app-pline">
        {t('Pnl over time rule')}
      </p>
      {coinsOnly}
    </section>
  );
}

export function PnlBreakdownCard({ time, search, hidden, perps }: { time: PnlTime; search: string; hidden: boolean; perps: PerpsBeside }) {
  const copy = moneyCopy.useCopy();
  const { ask, range, result } = time;
  return result.status === 'ready' && ask.kind !== 'invalid' && range !== null ? (
    <BreakdownCard data={result.data} search={search} hidden={hidden} copy={copy} perps={perps} />
  ) : null;
}
