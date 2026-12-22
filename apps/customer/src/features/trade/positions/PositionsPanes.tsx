import { Key, Pairs, Pane, PaneEmpty, PaneRow, PaneTabs, Shares, Stats, type Stat } from '@intafaced/ui/app';
import { SCALE, compareDecimal, dec } from '../../../data/decimal';
import { num } from '../../../data/figures';
import { marketName } from '../../../data/market-name';
import { leverageTimes, type VenuePosition } from '../venue-api';
import { Amount, Meter, Percent, Unknown, trendOf } from '../screen/records/figures';
import { RecordsUnowned } from '../screen/records/RecordsUnowned';
import { recordsCopy } from '../screen/records/records-copy';
import { notional } from './positions-math';
import type { AccountFigures } from './positions-records-reads';
import { liquidationDistance, moveImpact, nearestLiquidation, scenarios, shareOf, sidesOf, sumOfText } from './risk-math';
import { positionsRecordsCopy } from './positions-records-copy';

const NEAR = '0.1';

/** External: One venue position as the records panes read it: the venue that holds it and the venue's own figures. */
export type HeldPosition = { readonly venue: { readonly id: string; readonly name: string }; readonly position: VenuePosition };

const near = (distance: string | null) => distance !== null && (compareDecimal(distance, NEAR) ?? 1) < 0;

const times = (ratio: string | null) => {
  const parsed = dec(ratio);
  return parsed === null ? null : num.times(Number((parsed * 10_000n) / SCALE));
};

export function PositionsStrip({
  account,
  rows,
  read,
  down,
}: {
  account: AccountFigures;
  rows: readonly HeldPosition[];
  read: boolean;
  down: number;
}) {
  const { t } = positionsRecordsCopy.useCopy();
  const positions = rows.map((r) => r.position);
  const unrealised = read ? sumOfText(positions.map((p) => p.unrealisedPnl)) : null;
  const funding = account.funding === null ? null : sumOfText([...account.funding.values()].flatMap((byMarket) => [...byMarket.values()]));
  const nearest = read ? nearestLiquidation(positions) : null;
  const fall = scenarios(positions, account.equity).find((m) => m.percent === -5) ?? null;
  const used = shareOf(account.used, account.equity);
  const items: Stat[] = [
    {
      key: 'equity',
      label: t('equity'),
      value: <Amount value={account.equity} metric="equity" />,
      sub: down > 0 ? t('partly', { count: String(down) }) : undefined,
    },
    { key: 'unrealised', label: t('unrealised'), value: <Amount value={unrealised} signed />, trend: trendOf(unrealised) },
    {
      key: 'funding',
      label: t('funding'),
      value: <Amount value={funding} signed />,
      trend: trendOf(funding),
      sub: funding === null ? undefined : trendOf(funding) === 'loss' ? t('fundingPaid') : t('fundingGot'),
    },
    {
      key: 'used',
      label: t('used'),
      value: <Amount value={account.used} metric="used" />,
      sub: used === null ? undefined : t('usedSub', { share: num.share(used) }),
    },
    { key: 'ratio', label: t('ratio'), value: <Percent value={account.ratio} />, sub: t('ratioSub') },
    {
      key: 'nearest',
      label: t('nearest'),
      value: nearest ? <Percent value={nearest.distance} /> : <Unknown />,
      sub: nearest ? marketName(nearest.symbol) : read ? t('nearestNone') : undefined,
      trend: nearest && near(nearest.distance) ? 'loss' : undefined,
    },
    {
      key: 'down',
      label: t('ifDown'),
      value: <Amount value={read ? fall?.impact : null} signed />,
      trend: trendOf(fall?.impact),
      sub:
        !read || fall === null
          ? undefined
          : fall.liquidated.length
            ? t('ifDownSub', { count: String(fall.liquidated.length) })
            : t('ifDownNone'),
    },
  ];
  return (
    <section className="rec-strip" aria-label={t('strip')}>
      <Stats items={items} label={t('strip')} />
    </section>
  );
}

export function PositionsScope({
  value,
  onChange,
  venues,
  rows,
  answered,
}: {
  value: string;
  onChange: (next: string) => void;
  venues: readonly { id: string; name: string }[];
  rows: readonly HeldPosition[];
  answered: (venueId: string | null) => boolean;
}) {
  const { t } = positionsRecordsCopy.useCopy();
  const counted = (venueId: string | null, list: readonly HeldPosition[]) => (answered(venueId) ? num.count(list.length) : undefined);
  return (
    <PaneTabs
      label={t('scope')}
      value={value}
      onChange={onChange}
      tabs={[
        { id: 'all', label: t('allVenues'), count: counted(null, rows), testId: 'perps-blotter-venues' },
        ...venues.map((v) => ({
          id: v.id,
          label: v.name,
          count: counted(
            v.id,
            rows.filter((r) => r.venue.id === v.id),
          ),
        })),
      ]}
    />
  );
}

export function RiskCells({ row }: { row: HeldPosition }) {
  const p = row.position;
  const distance = liquidationDistance(p);
  const close = near(distance);
  return (
    <>
      <td className="lt-mono lt-nowrap" data-cell="liquidation">
        {p.liquidationPrice.known ? num.exact(p.liquidationPrice.value) : <Unknown />}
      </td>
      <td className="lt-mono lt-nowrap" data-cell="distance" data-trend={close ? 'loss' : undefined}>
        <Percent value={distance} />
      </td>
    </>
  );
}

export function PickedPosition({ row, funding }: { row: HeldPosition; funding: string | null }) {
  const { t } = positionsRecordsCopy.useCopy();
  const p = row.position;
  const up = moveImpact(p, 5);
  const fall = moveImpact(p, -5);
  return (
    <Pane
      title={t('picked', { side: t(`side_${p.side}`), symbol: marketName(p.symbol) })}
      sub={t('pickedSub', { venue: row.venue.name, leverage: t('times', { times: String(leverageTimes(p.leverageBps)) }) })}
      level={2}
    >
      <Pairs
        items={[
          { key: 'size', label: t('pSize'), value: num.exact(p.size) },
          { key: 'entry', label: t('pEntry'), value: num.exact(p.entryPrice) },
          { key: 'mark', label: t('pMark'), value: num.exact(p.markPrice) },
          {
            key: 'liquidation',
            label: t('pLiquidation'),
            value: p.liquidationPrice.known ? num.exact(p.liquidationPrice.value) : <Unknown />,
          },
          { key: 'distance', label: t('pDistance'), value: <Percent value={liquidationDistance(p)} /> },
          { key: 'margin', label: t('pMargin'), value: <Amount value={p.margin} /> },
          { key: 'funding', label: t('pFunding'), value: <Amount value={funding} signed />, trend: trendOf(funding) },
          { key: 'up', label: t('pUp'), value: <Amount value={up} signed />, trend: trendOf(up) },
          { key: 'down', label: t('pDown'), value: <Amount value={fall} signed />, trend: trendOf(fall) },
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

export function PositionsSideIdle({ account, rows, read }: { account: AccountFigures; rows: readonly HeldPosition[]; read: boolean }) {
  const { t } = positionsRecordsCopy.useCopy();
  const ranked = rows
    .map((r) => ({ row: r, distance: liquidationDistance(r.position) }))
    .filter((r): r is { row: HeldPosition; distance: string } => r.distance !== null)
    .sort((a, b) => compareDecimal(a.distance, b.distance) ?? 0)
    .slice(0, 6);
  return (
    <div className="rec-side-idle">
      <Pane title={t('account')} level={2}>
        <Pairs
          items={[
            { key: 'equity', label: t('equity'), value: <Amount value={account.equity} /> },
            { key: 'free', label: t('free'), value: <Amount value={account.free} metric="free" /> },
            { key: 'used', label: t('used'), value: <Amount value={account.used} /> },
            { key: 'maintenance', label: t('maintenance'), value: <Amount value={account.maintenance} /> },
            { key: 'ratio', label: t('ratio'), value: <Percent value={account.ratio} />, kind: 'total' },
          ]}
        />
      </Pane>
      <Pane title={t('closest')} level={2}>
        {ranked.length === 0 ? (
          read ? (
            <PaneEmpty>{t('closestNone')}</PaneEmpty>
          ) : null
        ) : (
          <ul className="rec-list">
            {ranked.map(({ row, distance }) => (
              <li key={`${row.venue.id}:${row.position.symbol}`}>
                <span className="rec-list-name">
                  {marketName(row.position.symbol)} <small>{t(`side_${row.position.side}`)}</small>
                </span>
                <Meter value={distance} tone={near(distance) ? 'loss' : undefined} />
                <span className="rec-list-figure">
                  <Percent value={distance} />
                </span>
              </li>
            ))}
          </ul>
        )}
      </Pane>
    </div>
  );
}

export function PositionsMoves({ positions, equity }: { positions: readonly VenuePosition[]; equity: string | null }) {
  const { t } = positionsRecordsCopy.useCopy();
  const moves = scenarios(positions, equity);
  const sides = sidesOf(positions);
  const longPart = shareOf(sides.long, sides.gross);
  const longShare = longPart === null ? 0 : Number(longPart);
  const shortShare = longPart === null ? 0 : 1 - longShare;
  const gross = times(shareOf(sides.gross, equity));
  return (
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
                <th scope="row">{num.percent(String(m.percent / 100))}</th>
                <td data-trend={trendOf(m.impact)}>
                  <Amount value={m.impact} signed />
                </td>
                <td>
                  <Amount value={m.equityAfter} />
                </td>
                <td data-trend={m.liquidated.length ? 'loss' : undefined}>
                  {m.liquidated.length ? m.liquidated.map(marketName).join(', ') : t('sNone')}
                  {m.unknown ? <small> · {t('sUnknown', { count: String(m.unknown) })}</small> : null}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Pane>
      <Pane title={t('sides')} sub={t('sidesSub')}>
        <div className="rec-sides">
          <Shares
            label={t('sides')}
            parts={[
              { key: 'long', label: t('long'), value: <Amount value={sides.long} />, share: longShare },
              { key: 'short', label: t('short'), value: <Amount value={sides.short} />, share: shortShare },
            ]}
          />
          <Pairs
            items={[
              { key: 'net', label: t('net'), value: <Amount value={sides.net} signed /> },
              { key: 'gross', label: t('gross'), value: <Amount value={sides.gross} /> },
              { key: 'lev', label: t('grossLeverage'), value: gross ?? <Unknown />, kind: 'total' },
            ]}
          />
          <ul className="rec-list" aria-label={t('sidesSub')}>
            {[...positions]
              .sort((a, b) => compareDecimal(notional(b), notional(a)) ?? 0)
              .map((p, i) => (
                <li key={`${i}:${p.symbol}`} data-side={p.side}>
                  <span className="rec-list-name">
                    {marketName(p.symbol)} <small>{t(`side_${p.side}`)}</small>
                  </span>
                  <Meter value={shareOf(notional(p), sides.gross)} tone={p.side === 'short' ? 'warn' : undefined} />
                  <span className="rec-list-figure">
                    <Amount value={notional(p)} asset="" />
                  </span>
                </li>
              ))}
          </ul>
        </div>
      </Pane>
    </PaneRow>
  );
}

export function PositionsNone() {
  const { t } = positionsRecordsCopy.useCopy();
  return (
    <Pane title={t('noPositions')} level={2}>
      <PaneEmpty
        action={
          <Key variant="line" href="/trade/futures">
            {t('openDesk')}
          </Key>
        }
      >
        {t('noPositionsNext')}
      </PaneEmpty>
    </Pane>
  );
}

export function PositionsConnect() {
  const { t } = positionsRecordsCopy.useCopy();
  const c = recordsCopy.useCopy().t;
  return (
    <RecordsUnowned
      label={t('strip')}
      stats={[t('equity'), t('unrealised'), t('funding'), t('used'), t('ratio'), t('nearest'), t('ifDown')]}
      columns={[
        c('cMarket'),
        c('cVenue'),
        c('cSide'),
        c('cSize'),
        c('cEntry'),
        c('cMark'),
        c('cMargin'),
        t('unrealised'),
        t('hLiquidation'),
        t('hDistance'),
      ]}
      lead={t('connectLead')}
      what={t('connectWhat')}
      panes={[
        { title: t('scenarios'), columns: [t('sMove'), t('sImpact'), t('sEquity'), t('sLiquidated')] },
        { title: t('sides'), columns: [t('long'), t('short'), t('net'), t('gross')] },
      ]}
    />
  );
}
