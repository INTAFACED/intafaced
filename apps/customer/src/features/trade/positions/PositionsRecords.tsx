import { useRef, useState, type ReactNode } from 'react';
import { Pairs, Pane, PaneEmpty, PaneRow, PaneTabs, Shares, Stats, type Stat } from '@intafaced/ui/app';
import { usePolled } from '../../protocol';
import { compareDecimal } from '../../../data/decimal';
import { fmtAmount, fmtPct } from '../../../data/format';
import { leverageTimes, type AsOf, type VenueAccountSummary, type VenueFundingPayment, type VenueUp } from '../venue-api';
import { VENUE_POLL_MS } from '../venue/poll';
import { WalletBar, useTradingAddress, useVenueActions, useVenueApi } from '../venue/VenueKit';
import { RecordsFrame } from '../screen/records/RecordsFrame';
import { VenueRecords, type RecordsContext } from '../screen/records/VenueRecords';
import { Amount, Meter, Percent, trendOf } from '../screen/records/figures';
import { useVenuePositions, VenuePositionsBody, type PositionRow, type RecordsLayout, type VenuePositionsRead } from './AllVenuesPositions';
import { notional } from './positions-math';
import { fundingBySymbol, liquidationDistance, moveImpact, nearestLiquidation, scenarios, shareOf, sidesOf, sumOfText } from './risk-math';
import { positionsRecordsCopy } from './positions-records-copy';

const FUNDING_WINDOW_MS = 7 * 24 * 3_600_000;
const NEAR = '0.1';

type T = ReturnType<typeof positionsRecordsCopy.useCopy>['t'];

export default function PositionsRecords({ off }: { off: ReactNode }) {
  return (
    <VenueRecords room="positions" off={off}>
      {(ctx) => <Positions {...ctx} />}
    </VenueRecords>
  );
}

function Positions({ status }: RecordsContext) {
  const owner = useTradingAddress();
  const { t } = positionsRecordsCopy.useCopy();
  if (!owner)
    return (
      <RecordsFrame room="positions" sub={t('sub')} side={<SideWallet />}>
        <Pane title={t('strip')} level={2}>
          <PaneEmpty>{t('connectLead')}</PaneEmpty>
          <p className="rec-lead">{t('connectWhat')}</p>
        </Pane>
      </RecordsFrame>
    );
  return <Owned owner={owner} status={status} />;
}

function SideWallet() {
  return (
    <div className="rec-wallet">
      <WalletBar />
    </div>
  );
}

function useSummaries(owner: string, read: VenuePositionsRead) {
  const venue = useVenueApi();
  const up = read.venues.filter((v) => v.down === null);
  const ids = up.map((v) => v.id).join(',');
  const since = useRef(new Date(Date.now() - FUNDING_WINDOW_MS).toISOString()).current;
  const summaries = usePolled<(AsOf<VenueAccountSummary> | null)[]>(
    async (signal) => ({
      ok: true,
      data: await Promise.all(
        up.map(async (v) => {
          const r = await venue.accountSummary(owner, signal, v.id);
          return r.ok ? r.data : null;
        }),
      ),
    }),
    `records-summary:${owner}:${ids}`,
    VENUE_POLL_MS,
  );
  const funding = usePolled<VenueFundingPayment[] | null>(
    async (signal) => {
      const all: VenueFundingPayment[] = [];
      for (const v of up) {
        const r = await venue.fundingPayments(owner, since, signal, v.id);
        if (!r.ok) return { ok: true, data: null };
        all.push(...r.data.value);
      }
      return { ok: true, data: all };
    },
    `records-funding:${owner}:${ids}`,
    60_000,
  );
  const list = summaries.data;
  const known = list !== null && list.every((s) => s !== null) ? list.flatMap((s) => (s ? [s.value] : [])) : null;
  const total = (pick: (s: VenueAccountSummary) => string) => (known === null ? null : sumOfText(known.map(pick)));
  const ratio = known !== null && known.length === 1 && known[0]!.marginRatio.known ? known[0]!.marginRatio.value : null;
  return {
    equity: total((s) => s.equity),
    free: total((s) => s.free),
    used: total((s) => s.usedMargin),
    maintenance: total((s) => s.maintenanceMargin),
    withdrawable: known === null || known.some((s) => s.withdrawable === undefined) ? null : total((s) => s.withdrawable ?? '0'),
    ratio:
      ratio ??
      (known !== null && known.length > 1
        ? shareOf(
            total((s) => s.maintenanceMargin),
            total((s) => s.equity),
          )
        : null),
    asOf: list?.find((s) => s !== null)?.asOf ?? null,
    funding: funding.data === null ? null : fundingBySymbol(funding.data),
  };
}

function Owned({ owner, status }: { owner: string; status: VenueUp }) {
  const { t } = positionsRecordsCopy.useCopy();
  const { run } = useVenueActions(owner);
  const read = useVenuePositions(owner, status);
  const account = useSummaries(owner, read);
  const [side, setSide] = useState<HTMLElement | null>(null);
  const [scope, setScope] = useState('all');
  const venues = read.venues.filter((v) => v.down === null);
  const rows = scope === 'all' ? read.rows : read.rows.filter((r) => r.venue.id === scope);
  const shown: VenuePositionsRead = scope === 'all' ? read : { ...read, rows };
  const positions = read.rows.map((r) => r.position);
  const moves = scenarios(positions, account.equity);
  const down = moves.find((m) => m.percent === -5) ?? null;
  const nearest = nearestLiquidation(positions);
  const fundingTotal = account.funding === null ? null : sumOfText([...account.funding.values()]);
  const unrealised = read.reads === null ? null : sumOfText(positions.map((p) => p.unrealisedPnl));
  const fundingOf = (row: PositionRow) =>
    account.funding === null ? null : (account.funding.get(row.position.symbol) ?? (read.reads === null ? null : '0'));
  const layout: RecordsLayout = {
    side,
    headers: [t('hLiquidation'), t('hDistance'), t('hFunding'), t('hDown')],
    cells: (row) => <RiskCells row={row} funding={fundingOf(row)} />,
    aside: (row) => <Picked row={row} funding={fundingOf(row)} t={t} />,
  };
  const stats: Stat[] = [
    { key: 'equity', label: t('equity'), value: <Amount value={account.equity} /> },
    { key: 'unrealised', label: t('unrealised'), value: <Amount value={unrealised} signed />, trend: trendOf(unrealised) },
    {
      key: 'funding',
      label: t('funding'),
      value: <Amount value={fundingTotal} signed />,
      trend: trendOf(fundingTotal),
      sub: fundingTotal === null ? undefined : trendOf(fundingTotal) === 'loss' ? t('fundingPaid') : t('fundingGot'),
    },
    {
      key: 'used',
      label: t('used'),
      value: <Amount value={account.used} />,
      sub: t('usedSub', { share: fmtShare(shareOf(account.used, account.equity)) }),
    },
    { key: 'free', label: t('free'), value: <Amount value={account.free} /> },
    { key: 'ratio', label: t('ratio'), value: <Percent value={account.ratio} />, sub: t('ratioSub') },
    {
      key: 'nearest',
      label: t('nearest'),
      value: nearest ? <Percent value={nearest.distance} /> : '—',
      sub: nearest ? nearest.symbol : t('nearestNone'),
      trend: nearest && near(nearest.distance) ? 'loss' : undefined,
    },
    {
      key: 'down',
      label: t('ifDown'),
      value: <Amount value={down?.impact} signed />,
      trend: trendOf(down?.impact),
      sub: down === null ? undefined : down.liquidated.length ? t('ifDownSub', { count: String(down.liquidated.length) }) : t('ifDownNone'),
    },
  ];
  return (
    <RecordsFrame
      room="positions"
      sub={t('sub')}
      side={
        <div className="rec-side" ref={setSide}>
          <div className="rec-side-idle">
            <Pane title={t('account')} level={2}>
              <Pairs
                items={[
                  { key: 'equity', label: t('equity'), value: <Amount value={account.equity} /> },
                  { key: 'free', label: t('free'), value: <Amount value={account.free} /> },
                  { key: 'used', label: t('used'), value: <Amount value={account.used} /> },
                  { key: 'maintenance', label: t('ratioSub'), value: <Amount value={account.maintenance} /> },
                  { key: 'ratio', label: t('ratio'), value: <Percent value={account.ratio} />, kind: 'total' },
                ]}
              />
            </Pane>
            <Pane title={t('closest')} level={2}>
              <Closest rows={read.rows} t={t} />
            </Pane>
          </div>
          <SideWallet />
        </div>
      }
    >
      <section className="rec-strip" aria-label={t('strip')}>
        <Stats items={stats} label={t('strip')} />
      </section>
      <PaneTabs
        label={t('scope')}
        value={scope}
        onChange={setScope}
        tabs={[
          { id: 'all', label: t('allVenues'), count: String(read.rows.length), testId: 'perps-blotter-venues' },
          ...venues.map((v) => ({ id: v.id, label: v.name, count: String(read.rows.filter((r) => r.venue.id === v.id).length) })),
        ]}
      />
      <div className="rec-fill rec-positions">
        <VenuePositionsBody owner={owner} status={status} run={run} read={shown} records={layout} />
      </div>
      <PaneRow cols="minmax(0, 1.45fr) minmax(0, 1fr)">
        <Pane title={t('scenarios')} sub={t('scenariosSub')} flush>
          <table className="rec-table">
            <thead>
              <tr>
                <th scope="col">{t('sMove')}</th>
                <th scope="col">{t('sImpact')}</th>
                <th scope="col">{t('sEquity')}</th>
                <th scope="col">{t('sLiquidated')}</th>
              </tr>
            </thead>
            <tbody>
              {moves.map((m) => (
                <tr key={m.percent} data-move={m.percent}>
                  <th scope="row">{`${m.percent > 0 ? '+' : '−'}${Math.abs(m.percent)}%`}</th>
                  <td data-trend={trendOf(m.impact)}>
                    <Amount value={m.impact} signed />
                  </td>
                  <td>
                    <Amount value={m.equityAfter} />
                  </td>
                  <td data-trend={m.liquidated.length ? 'loss' : undefined}>
                    {m.liquidated.length ? m.liquidated.join(', ') : t('sNone')}
                    {m.unknown ? <small> · {t('sUnknown', { count: String(m.unknown) })}</small> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Pane>
        <Pane title={t('sides')} sub={t('sidesSub')}>
          <SidesPart positions={positions} equity={account.equity} t={t} />
        </Pane>
      </PaneRow>
    </RecordsFrame>
  );
}

function fmtShare(value: string | null): string {
  return value === null ? '—' : fmtPct(value, { signed: false, places: 1 });
}

const near = (distance: string | null) => distance !== null && (compareDecimal(distance, NEAR) ?? 1) < 0;

function RiskCells({ row, funding }: { row: PositionRow; funding: string | null }) {
  const p = row.position;
  const distance = liquidationDistance(p);
  const close = near(distance);
  const down = moveImpact(p, -5);
  return (
    <>
      <td className="lt-mono lt-nowrap" data-cell="liquidation">
        {p.liquidationPrice.known ? p.liquidationPrice.value : '—'}
      </td>
      <td className="lt-mono lt-nowrap" data-cell="distance" data-trend={close ? 'loss' : undefined}>
        <Meter value={distance} tone={close ? 'loss' : undefined} />
        <Percent value={distance} />
      </td>
      <td className="lt-mono lt-nowrap" data-cell="funding" data-trend={trendOf(funding)}>
        <Amount value={funding} asset="" signed />
      </td>
      <td className="lt-mono lt-nowrap" data-cell="if-down" data-trend={trendOf(down)}>
        <Amount value={down} asset="" signed />
      </td>
    </>
  );
}

function Picked({ row, funding, t }: { row: PositionRow; funding: string | null; t: T }) {
  const p = row.position;
  const distance = liquidationDistance(p);
  return (
    <Pane
      title={t('picked', { side: t(`side_${p.side}`), symbol: p.symbol })}
      sub={t('pickedSub', { venue: row.venue.name, leverage: t('times', { times: String(leverageTimes(p.leverageBps)) }) })}
      level={2}
    >
      <Pairs
        items={[
          { key: 'size', label: t('pSize'), value: p.size },
          { key: 'entry', label: t('pEntry'), value: p.entryPrice },
          { key: 'mark', label: t('pMark'), value: p.markPrice },
          { key: 'liquidation', label: t('pLiquidation'), value: p.liquidationPrice.known ? p.liquidationPrice.value : '—' },
          { key: 'distance', label: t('pDistance'), value: <Percent value={distance} /> },
          { key: 'margin', label: t('pMargin'), value: <Amount value={p.margin} /> },
          { key: 'funding', label: t('pFunding'), value: <Amount value={funding} signed />, trend: trendOf(funding) },
          { key: 'up', label: t('pUp'), value: <Amount value={moveImpact(p, 5)} signed />, trend: trendOf(moveImpact(p, 5)) },
          { key: 'down', label: t('pDown'), value: <Amount value={moveImpact(p, -5)} signed />, trend: trendOf(moveImpact(p, -5)) },
          {
            key: 'pnl',
            label: t('pUnrealised'),
            value: <Amount value={p.unrealisedPnl} signed />,
            trend: trendOf(p.unrealisedPnl),
            kind: 'total',
          },
        ]}
      />
    </Pane>
  );
}

function Closest({ rows, t }: { rows: readonly PositionRow[]; t: T }) {
  const ranked = rows
    .map((r) => ({ row: r, distance: liquidationDistance(r.position) }))
    .filter((r): r is { row: PositionRow; distance: string } => r.distance !== null)
    .sort((a, b) => compareDecimal(a.distance, b.distance) ?? 0)
    .slice(0, 5);
  if (!ranked.length) return <p className="rec-muted">{t('closestNone')}</p>;
  return (
    <ul className="rec-closest">
      {ranked.map(({ row, distance }) => (
        <li key={`${row.venue.id}:${row.position.symbol}`}>
          <span>
            <b>{row.position.symbol}</b> <small>{t(`side_${row.position.side}`)}</small>
          </span>
          <Meter value={distance} tone={near(distance) ? 'loss' : undefined} />
          <span className="app-num">
            <Percent value={distance} />
          </span>
        </li>
      ))}
    </ul>
  );
}

function SidesPart({ positions, equity, t }: { positions: readonly PositionRow['position'][]; equity: string | null; t: T }) {
  const sides = sidesOf(positions);
  const longShare = Number(shareOf(sides.long, sides.gross) ?? '0');
  const leverage = shareOf(sides.gross, equity);
  return (
    <div className="rec-sides">
      <Shares
        label={t('sides')}
        parts={[
          { key: 'long', label: t('long'), value: <Amount value={sides.long} />, share: longShare },
          { key: 'short', label: t('short'), value: <Amount value={sides.short} />, share: 1 - longShare },
        ]}
      />
      <Pairs
        items={[
          { key: 'net', label: t('net'), value: <Amount value={sides.net} signed /> },
          { key: 'gross', label: t('gross'), value: <Amount value={sides.gross} /> },
          {
            key: 'lev',
            label: t('grossLeverage'),
            value: leverage === null ? '—' : t('times', { times: fmtAmount(leverage, { places: 2, fixed: true }) }),
            kind: 'total',
          },
        ]}
      />
      <ul className="rec-bars" aria-label={t('sidesSub')}>
        {[...positions]
          .sort((a, b) => compareDecimal(notional(b), notional(a)) ?? 0)
          .map((p) => (
            <li key={p.symbol} data-side={p.side}>
              <span>{p.symbol}</span>
              <Meter value={shareOf(notional(p), sides.gross)} tone={p.side === 'short' ? 'warn' : undefined} />
              <span className="app-num">
                <Amount value={notional(p)} asset="" />
              </span>
            </li>
          ))}
      </ul>
    </div>
  );
}
