import { useMemo, useState, type ReactNode } from 'react';
import { Button, ButtonLink, HIDDEN_MASK, Segmented } from '@intafaced/ui/lit';
import { Table, TimeLine, type TimePoint } from '@intafaced/ui/lit/templates';
import type { ProtectionView } from '@intafaced/contracts/trade-venue-door';
import { direction, fmtAmount, fmtPct, fmtPrice, UNKNOWN } from '../../../../../data';
import { dec, decOrNull, ratio, str, ZERO } from '../../../../../data/decimal';
import { useLocation } from '../../../../../app/location';
import { useNow } from '../../../../../shared/outside';
import { dayDate, stamp } from '../../../../../shared/time';
import { alertSymbolOf } from '../../../../charts';
import { useSession } from '../../../../session';
import { leverageTimes, type VenueFill, type VenueMarket, type VenueOrder, type VenuePosition, type VenueUp } from '../../../venue-api';
import { ReadProblem, VENUE_POLL_MS, useVenueAccount, useVenueApi } from '../../../venue/VenueKit';
import { useVenueRead } from '../../../venue/shared-read';
import { countdown } from '../../futures/ContractStrip';
import type { DeskParts } from '../../futures/desk-parts';
import { useBalance, useDeskView } from '../../futures/desk-view';
import { accountSheetHref } from '../account-sheet-address';
import { AccountDailyLoss, AccountPrivacy, dayPnl, useAccountHistory, useAccountSummary, NOT_OFFERED } from '../DeskAccount';
import { ClosedTrades } from '../DeskPnl';
import { collateralOf, cutShort, lastDays, resultsOver, type DayResult } from '../day-results';
import { conditionOf, useDeskAlerts } from '../desk-alerts-read';
import {
  exposureByCoin,
  fundingByDay,
  ifExitsHit,
  ifMarketsMove,
  nearestToFill,
  nearestToLiquidation,
  nextFundingOf,
  resultByMarket,
  sumOf,
  type ExitsHit,
} from './figures';
import { CoinName, ExposureRows, isNearLiquidation, Money, OwnBars, Result, Runway, Signed } from './parts';
import { Figure, WingEmpty, WingSection } from './WingSection';
import { Held, TakerSide } from './StartWing';
import { wingsCopy } from './wings-copy';

const DAYS = 30;
const FUNDING_DAYS = 14;
const DAY_MS = 86_400_000;
const SLOW_MS = 60_000;
const NEAR = 8;
const COINS = 7;
const MARKETS = 6;
const NO_POSITIONS: readonly VenuePosition[] = [];
const NO_ORDERS: readonly VenueOrder[] = [];
const NO_FILLS: readonly VenueFill[] = [];
const NO_PROTECTIONS: readonly ProtectionView[] = [];
const NO_POINTS: readonly TimePoint[] = [];

type OpenAlert = (symbol: string) => void;

export function EndWing({ parts, openAlert }: { parts: DeskParts; openAlert: OpenAlert }) {
  const { t } = wingsCopy.useCopy();
  const { owner } = parts;
  return owner ? (
    <OwnWing parts={parts} owner={owner} openAlert={openAlert} />
  ) : (
    <>
      <WingSection title={t('Equity')} area="account">
        {parts.account ? (
          <div className="wg-pad">{parts.account(null)}</div>
        ) : (
          <>
            <WingEmpty>{t('No wallet')}</WingEmpty>
            <div className="wg-keys">{parts.nextStep}</div>
          </>
        )}
      </WingSection>
      <WingSection title={t('To liquidation')} area="risk">
        <WingEmpty>{t('Nothing at risk')}</WingEmpty>
      </WingSection>
      <WingSection title={t('Fills')} area="fills">
        <WingEmpty>{t('No fills')}</WingEmpty>
      </WingSection>
      <WingSection title={t('Daily result')} area="days">
        <WingEmpty>{t('No days')}</WingEmpty>
      </WingSection>
    </>
  );
}

const sinceDays = (days: number) => new Date(Date.now() - days * DAY_MS).toISOString();

function OwnWing({ parts, owner, openAlert }: { parts: DeskParts; owner: string; openAlert: OpenAlert }) {
  const { status, perps, market } = parts;
  const venue = useVenueApi();
  const account = useVenueAccount(owner, { positions: true });
  const positions = account.positions.data?.value ?? NO_POSITIONS;
  const orders = account.openOrders.data?.value ?? NO_ORDERS;
  const exits = useVenueRead((signal) => venue.protections(owner, signal), `protections:${owner}`, VENUE_POLL_MS);
  const protections = exits.data?.protections ?? NO_PROTECTIONS;
  const [since] = useState(() => ({ month: sinceDays(DAYS), funding: sinceDays(FUNDING_DAYS) }));
  const month = useVenueRead((signal) => venue.fills(owner, since.month, signal), `wing-fills:${owner}:${since.month}`, SLOW_MS);
  const asset = collateralOf(parts.listing);
  return (
    <>
      <div className="wg-stack" data-area="account">
        <Equity status={status} owner={owner} positions={positions} protections={protections} />
        <Exposure positions={positions} />
        <ByMarket fills={month.data?.value ?? null} asset={asset} />
        <FundingPaid owner={owner} since={since.funding} />
        <Alerts market={market} openAlert={openAlert} />
      </div>
      <div className="wg-stack" data-area="risk">
        <ToLiquidation positions={positions} perps={perps} />
        <WhatIf owner={owner} positions={positions} />
        <NextFunding positions={positions} perps={perps} />
        <Closest orders={orders} protections={protections} perps={perps} />
      </div>
      <Fills status={status} owner={owner} fills={account.fills.data?.value ?? NO_FILLS} perps={perps} />
      <DailyResult fills={month.data?.value ?? null} asset={asset} />
    </>
  );
}

function MoveMoney() {
  const { t } = wingsCopy.useCopy();
  const here = useLocation();
  return (
    <div className="wg-keys">
      <ButtonLink tone="primary" size="sm" href={accountSheetHref(here, true)}>
        {t('Deposit')}
      </ButtonLink>
      <ButtonLink tone="secondary" size="sm" href={accountSheetHref(here, true)}>
        {t('Move')}
      </ButtonLink>
    </div>
  );
}

function Equity({
  status,
  owner,
  positions,
  protections,
}: {
  status: VenueUp;
  owner: string;
  positions: readonly VenuePosition[];
  protections: readonly ProtectionView[];
}) {
  const { t } = wingsCopy.useCopy();
  const shown = useBalance();
  const summary = useAccountSummary(owner);
  const day = useAccountHistory(owner, 'day');
  const month = useAccountHistory(owner, 'month');
  const account = summary.data?.value ?? null;
  const today = dayPnl(day.data?.value.pnl ?? null);
  const points = month.data?.value.accountValue.known ? month.data.value.accountValue.value : NO_POINTS;
  const marginRatio = account
    ? account.marginRatio.known
      ? account.marginRatio.value
      : decOrNull(ratio(dec(account.usedMargin) ?? ZERO, dec(account.equity) ?? ZERO))
    : null;
  const exit = (hit: ExitsHit | null) =>
    hit === null ? (
      UNKNOWN
    ) : (
      <>
        {hit.covered < hit.open ? <span className="wg-quiet">{t('Covers some', { covered: hit.covered, open: hit.open })} </span> : null}
        <Result value={hit.result} />
      </>
    );
  return (
    <WingSection title={t('Equity')} note={account?.marginMode === 'isolated' ? undefined : t('Cross margin')} tools={<AccountPrivacy />}>
      <div className="wg-pad">
        <p className="wg-lead">
          <strong className="lt-num" data-testid="perps-wing-equity">
            <Money value={account?.equity ?? null} />
          </strong>
          {today === null ? null : (
            <span>
              <Result value={today} /> {t('Today')}
            </span>
          )}
          <span className="wg-quiet wg-end">{t('Thirty days')}</span>
        </p>
        <AccountDailyLoss owner={owner} />
        <ReadProblem failure={summary.failure?.code === NOT_OFFERED ? null : summary.failure} venueName={status.venue.displayName} />
        <div className="wg-line">
          <TimeLine
            label={t('Equity chart')}
            points={points}
            keys={t('Equity chart')}
            empty={UNKNOWN}
            readout={(point) => `${shown(fmtAmount(point.value, { places: 2, fixed: true }))} · ${stamp(point.at)}`}
            tone="up"
          />
        </div>
        <dl className="wg-figures">
          <Figure name={t('Available')}>
            <Money value={account?.free ?? null} />
          </Figure>
          <Figure name={t('Margin used')}>
            <Money value={account?.usedMargin ?? null} />
          </Figure>
          <Figure name={t('Margin ratio')}>{shown(fmtPct(marginRatio, { places: 1, signed: false }))}</Figure>
          <Figure name={t('Withdrawable')}>
            <Money value={account?.withdrawable ?? null} />
          </Figure>
        </dl>
        <dl className="wg-rows">
          <div>
            <dt>{t('If stops hit')}</dt>
            <dd>{exit(ifExitsHit(positions, protections, 'stop_loss'))}</dd>
          </div>
          <div>
            <dt>{t('If targets hit')}</dt>
            <dd>{exit(ifExitsHit(positions, protections, 'take_profit'))}</dd>
          </div>
        </dl>
        <MoveMoney />
      </div>
    </WingSection>
  );
}

function Exposure({ positions }: { positions: readonly VenuePosition[] }) {
  const { t } = wingsCopy.useCopy();
  const shown = useBalance();
  const rows = exposureByCoin(positions);
  return (
    <WingSection title={t('Exposure')} note={t('Short and long')}>
      {rows.length === 0 ? (
        <WingEmpty>{t('No positions test')}</WingEmpty>
      ) : (
        <ExposureRows rows={rows.slice(0, COINS)}>
          {(value) => (
            <Signed value={str(value)}>{shown(fmtAmount(str(value < ZERO ? -value : value), { places: 2, compact: true }))}</Signed>
          )}
        </ExposureRows>
      )}
    </WingSection>
  );
}

function ByMarket({ fills, asset }: { fills: readonly VenueFill[] | null; asset: string | null }) {
  const { t } = wingsCopy.useCopy();
  const rows = useMemo(() => (fills && asset ? resultByMarket(fills, asset) : []), [fills, asset]);
  return (
    <WingSection title={t('By market')} note={fills && cutShort(fills) ? t('Latest trades') : t('Thirty days')}>
      {rows.length === 0 ? (
        <WingEmpty>{fills === null ? t('Reading') : t('No trades')}</WingEmpty>
      ) : (
        <ExposureRows rows={rows.slice(0, MARKETS)}>{(value) => <Result value={str(value)} />}</ExposureRows>
      )}
    </WingSection>
  );
}

function FundingPaid({ owner, since }: { owner: string; since: string }) {
  const { t } = wingsCopy.useCopy();
  const shown = useBalance();
  const venue = useVenueApi();
  const read = useVenueRead((signal) => venue.fundingPayments(owner, since, signal), `wing-funding:${owner}:${since}`, SLOW_MS);
  const payments = read.data?.value ?? null;
  const days = useMemo(() => fundingByDay(payments ?? [], lastDays(Date.now(), FUNDING_DAYS)), [payments]);
  const total = payments && payments.length > 0 ? sumOf(payments.map((one) => one.amount)) : null;
  return (
    <WingSection
      title={t('Funding by day')}
      note={
        <>
          {t('Fourteen days')} · <Result value={total} />
        </>
      }
    >
      {total === null ? (
        <WingEmpty>{payments === null ? t('Reading') : t('No funding paid')}</WingEmpty>
      ) : (
        <div className="wg-pad">
          <OwnBars
            name={t('Funding by day')}
            bars={days.map((one) => ({
              key: one.day,
              value: one.value,
              label: t('Day bar', { day: dayDate(one.day), result: shown(fmtAmount(str(one.value), { places: 2 })) }),
            }))}
          />
        </div>
      )}
    </WingSection>
  );
}

function Alerts({ market, openAlert }: { market: VenueMarket; openAlert: OpenAlert }) {
  const { t } = wingsCopy.useCopy();
  const { userId } = useSession();
  return (
    <WingSection
      title={t('Alerts')}
      tools={
        <Button tone="quiet" size="sm" onClick={() => openAlert(market.symbol)}>
          {t('New alert')}
        </Button>
      }
    >
      {userId === null ? <WingEmpty>{t('Alerts signed out')}</WingEmpty> : <OwnAlerts userId={userId} />}
    </WingSection>
  );
}

function OwnAlerts({ userId }: { userId: string }) {
  const { t } = wingsCopy.useCopy();
  const { api } = useSession();
  const read = useDeskAlerts(api, userId);
  const waiting = (read.data?.items ?? []).filter((row) => row.kind === 'price' && row.status === 'active');
  if (waiting.length === 0) return <WingEmpty>{read.data === null ? t('Reading') : t('No alerts')}</WingEmpty>;
  return (
    <dl className="wg-rows wg-pad">
      {waiting.map((row) => {
        const symbol = alertSymbolOf(row);
        const condition = conditionOf(row);
        return (
          <div key={row.id}>
            <dt>
              {t(condition === 'greater_than' ? 'Alert above' : condition === 'less_than' ? 'Alert below' : 'Alert other', { symbol })}
            </dt>
            <dd className="lt-num">{fmtAmount(row.targetPrice)}</dd>
          </div>
        );
      })}
    </dl>
  );
}

const tickOf = (perps: readonly VenueMarket[], symbol: string) => perps.find((one) => one.symbol === symbol)?.tickSize ?? null;

const PositionName = ({ position }: { position: VenuePosition }) => (
  <CoinName symbol={position.symbol}>
    <Held position={position} size={`${leverageTimes(position.leverageBps)}×`} />
  </CoinName>
);

function ToLiquidation({ positions, perps }: { positions: readonly VenuePosition[]; perps: readonly VenueMarket[] }) {
  const { t } = wingsCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const near = nearestToLiquidation(positions);
  return (
    <WingSection title={t('To liquidation')} note={t('Nearest first')}>
      <Table
        caption={t('To liquidation')}
        dense
        scroll
        rows={near.slice(0, NEAR)}
        rowKey={(row) => row.position.symbol}
        empty={<WingEmpty>{t('Nothing at risk')}</WingEmpty>}
        columns={[
          { key: 'position', label: t('Position'), cell: (row) => <PositionName position={row.position} /> },
          {
            key: 'mark',
            label: t('Mark'),
            align: 'end',
            cell: (row) => fmtPrice(row.position.markPrice, tickOf(perps, row.position.symbol)),
          },
          {
            key: 'liquidation',
            label: t('Liquidation'),
            align: 'end',
            cell: (row) => shown(fmtPrice(row.liquidation, tickOf(perps, row.position.symbol))),
          },
          {
            key: 'away',
            label: t('Away'),
            align: 'end',
            cell: (row) => (
              <span className="wg-away" data-near={!hideBalances && isNearLiquidation(row.away) ? '' : undefined}>
                {shown(fmtPct(row.away, { places: 1, signed: false }))}
                <Runway away={row.away} />
              </span>
            ),
          },
        ]}
      />
      {near.length > NEAR ? <p className="wg-more">{t('And more', { count: near.length - NEAR })}</p> : null}
    </WingSection>
  );
}

function WhatIf({ owner, positions }: { owner: string; positions: readonly VenuePosition[] }) {
  const { t } = wingsCopy.useCopy();
  const shown = useBalance();
  const { hideBalances } = useDeskView();
  const summary = useAccountSummary(owner);
  const account = summary.data?.value ?? null;
  const moves = account && positions.length > 0 ? ifMarketsMove(positions, account.equity, account.usedMargin) : null;
  return (
    <WingSection title={t('What if')} note={t('All together')}>
      {moves === null ? (
        <WingEmpty>{t('No positions test')}</WingEmpty>
      ) : (
        <>
          <Table
            caption={t('What if')}
            dense
            scroll
            rows={moves}
            rowKey={(row) => String(row.percent)}
            columns={[
              {
                key: 'move',
                label: t('Every market moves'),
                cell: (row) => <Signed value={String(row.percent)}>{`${String(row.percent).replace('-', '')}%`}</Signed>,
              },
              { key: 'result', label: t('Your result'), align: 'end', cell: (row) => <Result value={row.pnl} /> },
              { key: 'equity', label: t('Equity after'), align: 'end', cell: (row) => <Money value={row.equity} /> },
              {
                key: 'ratio',
                label: t('Margin ratio'),
                align: 'end',
                cell: (row) => shown(fmtPct(row.marginRatio, { places: 1, signed: false })),
              },
              {
                key: 'liquidated',
                label: t('Liquidated'),
                align: 'end',
                cell: (row) =>
                  hideBalances ? (
                    HIDDEN_MASK
                  ) : row.liquidated === 0 ? (
                    t('None')
                  ) : (
                    <Signed value="-1">{t('Positions count', { count: row.liquidated })}</Signed>
                  ),
              },
            ]}
          />
          <p className="wg-more">{t('What if note')}</p>
        </>
      )}
    </WingSection>
  );
}

function NextFunding({ positions, perps }: { positions: readonly VenuePosition[]; perps: readonly VenueMarket[] }) {
  const { t } = wingsCopy.useCopy();
  const now = useNow(1_000);
  const rows = nextFundingOf(positions, perps);
  const soonest = rows
    .flatMap((row) => {
      const market = perps.find((one) => one.symbol === row.position.symbol);
      return market?.funding.known ? [market.funding.value.nextFundingAt] : [];
    })
    .sort((a, b) => Date.parse(a) - Date.parse(b))[0];
  const left = soonest ? countdown(soonest, now) : null;
  return (
    <WingSection title={t('Next funding')} note={left === null ? t('At this rate') : `${left} · ${t('At this rate')}`} area="next-funding">
      <Table
        caption={t('Next funding')}
        dense
        scroll
        rows={rows.slice(0, NEAR)}
        rowKey={(row) => row.position.symbol}
        empty={<WingEmpty>{t('No funding due')}</WingEmpty>}
        columns={[
          { key: 'position', label: t('Position'), cell: (row) => <PositionName position={row.position} /> },
          { key: 'rate', label: t('Rate'), align: 'end', cell: (row) => fmtPct(row.rate, { places: 4 }) },
          { key: 'value', label: t('Value'), align: 'end', cell: (row) => <Money value={row.value} /> },
          { key: 'pays', label: t('Next'), align: 'end', cell: (row) => <Result value={row.pays} /> },
        ]}
      />
      {rows.length === 0 ? null : (
        <p className="wg-total">
          <span>{t('All positions', { count: rows.length })}</span>
          <Result value={sumOf(rows.map((row) => row.pays))} />
        </p>
      )}
    </WingSection>
  );
}

const WAITS = { limit: 'Limit', stop: 'Stop', target: 'Target' } as const;

function Closest({
  orders,
  protections,
  perps,
}: {
  orders: readonly VenueOrder[];
  protections: readonly ProtectionView[];
  perps: readonly VenueMarket[];
}) {
  const { t } = wingsCopy.useCopy();
  const shown = useBalance();
  const rows = nearestToFill(orders, protections, (symbol) => {
    const market = perps.find((one) => one.symbol === symbol);
    return market?.mark.known ? market.mark.value : null;
  });
  return (
    <WingSection title={t('Closest')} note={t('Closest note')} grow>
      <Table
        caption={t('Closest')}
        dense
        scroll
        rows={rows}
        rowKey={(row) => row.key}
        empty={<WingEmpty>{t('No waiting')}</WingEmpty>}
        columns={[
          {
            key: 'order',
            label: t('Order'),
            cell: (row) => (
              <CoinName symbol={row.symbol}>
                <span className="wg-held">
                  <Signed value={row.side === 'buy' ? '1' : '-1'}>{t(WAITS[row.kind])}</Signed>
                </span>
              </CoinName>
            ),
          },
          { key: 'mark', label: t('Mark'), align: 'end', cell: (row) => fmtPrice(row.mark, tickOf(perps, row.symbol)) },
          { key: 'price', label: t('Price'), align: 'end', cell: (row) => shown(fmtPrice(row.price, tickOf(perps, row.symbol))) },
          { key: 'away', label: t('Away'), align: 'end', cell: (row) => shown(fmtPct(row.away, { places: 1, signed: false })) },
          { key: 'size', label: t('Size'), align: 'end', cell: (row) => shown(fmtAmount(row.size)) },
        ]}
      />
    </WingSection>
  );
}

function Fills({
  status,
  owner,
  fills,
  perps,
}: {
  status: VenueUp;
  owner: string;
  fills: readonly VenueFill[];
  perps: readonly VenueMarket[];
}) {
  const { t } = wingsCopy.useCopy();
  const shown = useBalance();
  const [tab, setTab] = useState<'fills' | 'closed'>('fills');
  const tabs = (
    <Segmented<'fills' | 'closed'>
      label={t('Fills')}
      value={tab}
      onChange={setTab}
      options={[
        { value: 'fills', label: t('Fills') },
        { value: 'closed', label: t('Closed trades') },
      ]}
    />
  );
  return (
    <TabbedSection name={t('Fills')} tabs={tabs} note={tab === 'fills' ? t('This week') : undefined} area="fills">
      {tab === 'closed' ? (
        <div className="wg-scroll">
          <ClosedTrades status={status} owner={owner} />
        </div>
      ) : (
        <Table
          caption={t('Fills')}
          dense
          scroll
          rows={fills}
          rowKey={(row) => row.fillId}
          empty={<WingEmpty>{t('No fills')}</WingEmpty>}
          columns={[
            { key: 'time', label: t('Time'), cell: (row) => stamp(row.filledAt) },
            { key: 'market', label: t('Market'), cell: (row) => <CoinName symbol={row.symbol} /> },
            { key: 'side', label: t('Side'), cell: (row) => <TakerSide side={row.side} /> },
            { key: 'price', label: t('Price'), align: 'end', cell: (row) => fmtPrice(row.price, tickOf(perps, row.symbol)) },
            { key: 'size', label: t('Size'), align: 'end', cell: (row) => shown(fmtAmount(row.amount)) },
            { key: 'fee', label: t('Fee'), align: 'end', cell: (row) => shown(fmtAmount(row.venueFee, { places: 4 })) },
            { key: 'realised', label: t('Realised'), align: 'end', cell: (row) => <Result value={row.realisedPnl} /> },
          ]}
        />
      )}
    </TabbedSection>
  );
}

function TabbedSection({
  name,
  tabs,
  note,
  tools,
  area,
  children,
}: {
  name: string;
  tabs: ReactNode;
  note?: ReactNode;
  tools?: ReactNode;
  area?: string;
  children: ReactNode;
}) {
  return (
    <section className="wg-section" data-area={area} aria-label={name}>
      <header className="wg-head" data-lit-segmented="tabs-line">
        {tabs}
        <span className="wg-note">{note}</span>
        {tools}
      </header>
      {children}
    </section>
  );
}

const known = (day: DayResult) => (day.state === 'result' ? [{ day: day.day, value: dec(day.result) ?? ZERO }] : []);

function DailyResult({ fills, asset }: { fills: readonly VenueFill[] | null; asset: string | null }) {
  const { t } = wingsCopy.useCopy();
  const shown = useBalance();
  const days = useMemo(() => (fills && asset ? resultsOver(fills, lastDays(Date.now(), DAYS), asset) : []), [fills, asset]);
  const traded = days.flatMap(known);
  const whole = days.every((day) => day.state !== 'unknown');
  const total = traded.length === 0 || !whole ? null : sumOf(traded.map((one) => str(one.value)));
  const order = [...traded].sort((a, b) => (a.value === b.value ? 0 : a.value > b.value ? -1 : 1));
  const [best, worst] = [order[0], order.at(-1)];
  const result = (day: DayResult) =>
    day.state === 'result'
      ? shown(fmtAmount(day.result, { places: 2, fixed: true }))
      : t(day.state === 'none' ? 'Day none' : 'Day unknown');
  return (
    <WingSection
      title={t('Daily result')}
      note={
        <>
          {t('Thirty days')} · <Result value={total} />
        </>
      }
      area="days"
    >
      {traded.length === 0 ? (
        <WingEmpty>{fills === null ? t('Reading') : t('No days')}</WingEmpty>
      ) : (
        <div className="wg-pad">
          <OwnBars
            name={t('Daily result')}
            bars={days.map((day) => ({
              key: day.day,
              value: day.state === 'result' ? dec(day.result) : day.state === 'none' ? ZERO : null,
              label: t('Day bar', { day: dayDate(day.day), result: result(day) }),
            }))}
          />
          <dl className="wg-figures" data-columns="3">
            <Figure name={t('Best day')}>
              <Result value={best ? str(best.value) : null} />
            </Figure>
            <Figure name={t('Worst day')}>
              <Result value={worst ? str(worst.value) : null} />
            </Figure>
            <Figure name={t('Days up')}>
              {shown(t('Days of', { up: traded.filter((one) => direction(str(one.value)) === 'up').length, count: traded.length }))}
            </Figure>
          </dl>
          <p className="wg-quiet">{t('Result note')}</p>
        </div>
      )}
    </WingSection>
  );
}
