import { useEffect, useRef, useState, type ReactNode } from 'react';
import { coverOf, shareCovered } from '../../base/cover.ts';
import { usePart, whileSeen } from '../../base/use-live.ts';
import { abs, cmp } from '../../base/dec.ts';
import { byLoss, DEFAULT_MOVE } from '../../base/trade-risk.ts';
import type { Danger, Order, Position } from '../../plug.ts';
import { useKept } from '../columns/kept.ts';
import { baseOf, coinOf, known, type Need } from '../columns/trail.ts';
import { cash, Face, marketsBy, pct, tone, useKnown, useOpen, usePlug } from '../columns/kit.tsx';
import { isLeft } from '../columns/left.ts';
import { useScenario, exitWord } from './scenario.tsx';
import { useReading } from './book.tsx';
import './trade-risks.css';

// Keep order replies and money separate. Give each trade one route to a repair,
// with stop protection taking priority over a general link to the coin.
export function useTradeNeeds(all: readonly Need[], positions: readonly Position[] | null) {
  const markets = new Set(positions?.map((p) => p.market));
  const repairs = new Map<string, Need>();
  const need = all.filter((n) => {
    if (!n.market || n.page.k === 'lost' || !markets.has(n.market)) return true;
    if (!repairs.has(n.market) || n.page.k === 'exit' || n.act === 'Cover it') repairs.set(n.market, n);
    return false;
  });
  // A refresh can take the repair away before it brings the orders back.
  // Never mistake that interval, or a missing stop action, for an all-clear.
  const plug = usePlug();
  const protectedTrades = usePart(plug.positions, (rows) =>
    rows.every((p) => p.guardsRead !== 'old' && p.guardsRead !== 'unknown' && coverOf(p).is === 'whole'),
  );
  const current = usePart(plug.account, () => true);
  // When positions are unread (`loading` or `unknown`, including before a wallet is open),
  // `<Needs>` itself shows `useWhy` and the wallet action (`who.next.wallet`) rather than an all-clear.
  // Once a positions array is present, require a fresh `known` read (and covered guards for open trades) before claiming calm.
  const calm =
    !repairs.size &&
    (positions === null ||
      (protectedTrades.is === 'known' &&
        (positions.length === 0 ||
          (current.is === 'known' && protectedTrades.value && plug.orders.read().is === 'known' && plug.dangers.read().is === 'known'))));
  return { need, repairs, calm };
}

function reasons(p: Position, dangers: readonly Danger[], track = false) {
  const cover = coverOf(p);
  const parts = [
    cover.is === 'part'
      ? 'Stop covers ' + shareCovered(cover, p.size)
      : cover.is === 'none'
        ? 'No stop'
        : cover.is === 'whole'
          ? 'Stop set'
          : cover.is === 'late'
            ? 'Stop after liquidation'
            : cover.is === 'fired'
              ? 'Stop still filling'
              : 'Stops unknown',
  ];
  if (p.room !== null && cmp(p.room, '0.1') <= 0) parts.push('Liquidation ' + pct(p.room, 1, false) + ' away');
  for (const d of dangers) {
    if (d.market !== p.market || d.draft || isLeft(d)) continue;
    if (d.kind === 'weekend' || d.kind === 'closed market') parts.push('May jump at open');
    if (d.kind === 'funding') parts.push('High funding');
    if (d.kind === 'crash') parts.push('Sharp move');
    if (d.kind === 'stop' && d.fix) parts.push('Large loss at stop');
    if (d.kind === 'near liquidation' && p.room === null) parts.push('Near liquidation');
  }
  // The position track already names the stop or its absence.
  if (track && (cover.is === 'whole' || cover.is === 'none')) parts.shift();
  return [...new Set(parts)].join(' · ');
}

type Rows = ReturnType<typeof byLoss<Position>>;
export type RiskInTrade = { trade: Position; detail: ReactNode; needs: boolean; priced: boolean };
type Repairs = { repairs: ReadonlyMap<string, Need>; inTrades?: ((rows: RiskInTrade[]) => ReactNode) | undefined };
type Choice = Repairs & { onLead?: ((market: string) => void) | undefined };
export function TradeRisks({ onLead, repairs, inTrades }: Choice) {
  const r = useReading();
  if (!r) return <LiveRisks repairs={repairs} onLead={onLead} inTrades={inTrades} />;
  return r.ranked.length ? (
    <Comparison
      updating={!r.ready}
      repairs={repairs}
      inTrades={inTrades}
      rows={r.ranked}
      percent={r.percent}
      chosen={r.focus?.market}
      select={r.choose}
    />
  ) : (
    <p className="words">Reading trades…</p>
  );
}

const RISK_PACE_MS = 2_500;
const positionRiskKey = (all: readonly Position[]): string =>
  all
    .map((p) =>
      [
        p.market,
        p.side,
        p.size,
        p.leverage,
        p.marginMode,
        p.guardsRead ?? '',
        p.fired ? '1' : '0',
        p.stop?.trigger ?? '',
        p.stop?.covers ?? '',
        p.target?.trigger ?? '',
        p.target?.covers ?? '',
        (p.guards ?? []).map((g) => `${g.orderId}:${g.kind}:${g.trigger}:${g.covers}:${g.state}`).join(','),
      ].join(':'),
    )
    .join('|');
const orderRiskKey = (all: readonly Order[]): string =>
  all
    .map((o) => `${o.id}:${o.market}:${o.side}:${o.kind}:${o.size}:${o.filled}:${o.price ?? ''}:${o.trigger ?? ''}:${o.role ?? ''}`)
    .join('|');

// Ordinary Home listens here, so that a price change needn't redraw all its charts.
function LiveRisks({ onLead, repairs, inTrades }: Choice) {
  const plug = usePlug(),
    open = useOpen(),
    posStruct = usePart(plug.positions, positionRiskKey),
    ordStruct = usePart(plug.orders, orderRiskKey),
    acctState = usePart(plug.account, () => true),
    [tick, setTick] = useState(0),
    lastRun = useRef(0),
    timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const posKey = 'value' in posStruct ? posStruct.value : '',
    ordKey = 'value' in ordStruct ? ordStruct.value : '',
    hasPositions = posKey.length > 0,
    hasOrders = 'value' in ordStruct,
    hasAccount = 'value' in acctState,
    ready = posStruct.is === 'known' && ordStruct.is === 'known' && acctState.is === 'known';
  const rows = useKept([plug, posKey, ordKey, hasOrders, hasAccount, ready, tick], () => {
    const positions = known(plug.positions.read()) ?? [],
      orders = known(plug.orders.read()),
      account = known(plug.account.read());
    return byLoss(orders && account ? plug.whatIf : null, positions);
  });
  useEffect(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    lastRun.current = Date.now();
  }, [rows]);
  // Recompute immediately when positions/orders/stops structurally change; pace mark-only equity/PnL ticks.
  useEffect(() => {
    if (!hasPositions || !hasOrders || !hasAccount) return;
    const poke = () => {
      if (timer.current !== undefined) return;
      const wait = Math.max(0, RISK_PACE_MS - (Date.now() - lastRun.current));
      timer.current = setTimeout(() => {
        timer.current = undefined;
        setTick((n) => n + 1);
      }, wait);
    };
    const offPos = whileSeen(plug.positions.watch)(poke),
      offAcct = whileSeen(plug.account.watch)(poke);
    return () => {
      offPos();
      offAcct();
      clearTimeout(timer.current);
      timer.current = undefined;
    };
  }, [plug, hasPositions, hasOrders, hasAccount]);
  const [pinned, pin] = useState<string>();
  const lead = rows.find((x) => x.trade.market === pinned) ?? rows[0];
  const market = lead?.trade.market;
  useEffect(() => {
    if (ready && market) {
      pin(market);
      onLead?.(market);
    }
  }, [ready, market, onLead]);
  if (!rows.length) return <p className="words">Waiting for current positions, orders and margin.</p>;
  return (
    <Comparison
      updating={!ready}
      repairs={repairs}
      inTrades={inTrades}
      rows={rows}
      percent={DEFAULT_MOVE}
      lead={lead}
      select={(market) => open('', coinOf(plug, market))}
    />
  );
}

function Comparison({
  updating = false,
  repairs,
  inTrades,
  rows,
  percent,
  chosen,
  lead,
  select,
}: Repairs & {
  updating?: boolean;
  rows: Rows;
  percent: number;
  chosen?: string | undefined;
  lead?: Rows[number] | undefined;
  select: (market: string) => void;
}) {
  const plug = usePlug(),
    open = useOpen(),
    dangers = useKnown(plug.dangers) ?? [];
  const scenario = useScenario();
  const forecast = scenario?.result;
  const target = (id: string) => forecast?.ends.get(id);
  const limited = rows.some((r) => r.unsure);
  const shown = scenario ? rows.map((row) => ({ ...row, change: target(row.trade.market)?.change ?? null })) : rows;
  const repairFor = (market: string) => {
    const repair = repairs.get(market);
    if (!repair) return null;
    const page = repair.page;
    return (
      <button
        className="risk-repair"
        type="button"
        aria-label={repair.act + ' · ' + baseOf(plug, market)}
        onClick={() => open('', page.k === 'sure' && page.draft.do === 'close' ? coinOf(plug, market) : page)}
      >
        {repair.act}
      </button>
    );
  };
  const ends = (markets: readonly string[]) =>
    markets.length ? ' · Liquidation of ' + markets.map((id) => baseOf(plug, id)).join(', ') : '';
  return (
    <>
      {!inTrades || updating || repairs.size ? (
        <div className="risk-head">
          <h2>
            {scenario
              ? 'Change by trade'
              : updating
                ? 'Updating risk…'
                : repairs.size > 1
                  ? repairs.size + ' things need you'
                  : repairs.size
                    ? 'One thing needs you'
                    : 'Open risk'}
          </h2>
          <span>{scenario ? cash(forecast?.parts.trades, true) : percent + '% against each trade'}</span>
        </div>
      ) : null}
      {!updating && lead && lead.change !== null && cmp(lead.change, '0') < 0 ? (
        scenario ? (
          <p className="risk-lead">
            {baseOf(plug, lead.trade.market)} {lead.trade.side} ·{' '}
            {target(lead.trade.market) ? exitWord(target(lead.trade.market)?.ends) : 'Unknown'}
          </p>
        ) : (
          <p className="risk-lead">
            If {baseOf(plug, lead.trade.market)} {lead.trade.side === 'long' ? 'falls' : 'rises'} {percent}%, you lose{' '}
            <b className="down">{cash(abs(lead.change))}</b>.
          </p>
        )
      ) : null}
      {inTrades ? (
        inTrades(
          shown.map(({ trade, change, liquidated }) => {
            const why = reasons(trade, dangers, true);
            const repair = scenario ? null : repairFor(trade.market);
            return {
              trade,
              needs: !!repair || !!liquidated.length || !!why,
              priced: change !== null,
              detail: (
                <div className="risk-under">
                  <button
                    type="button"
                    className="risk-condition"
                    onClick={() => select(trade.market)}
                    aria-pressed={chosen === undefined ? undefined : chosen === trade.market}
                  >
                    <span>
                      {scenario ? (
                        'Change from now'
                      ) : (
                        <>
                          If {baseOf(plug, trade.market)} {trade.side === 'long' ? 'falls' : 'rises'} {percent}%{why ? ' · ' + why : ''}
                          {ends(liquidated)}
                        </>
                      )}
                    </span>
                    <b className={tone(change)}>{change === null ? 'Unknown' : cash(change, true)}</b>
                  </button>
                  {repair}
                </div>
              ),
            };
          }),
        )
      ) : (
        <div className="risk-rows">
          {shown.map(({ trade: p, change, liquidated }) => {
            const symbol = baseOf(plug, p.market);
            return (
              <div key={p.market} className="risk-row">
                <button
                  className="risk-pick"
                  type="button"
                  aria-pressed={chosen === undefined ? undefined : chosen === p.market}
                  onClick={() => select(p.market)}
                >
                  <Face of={symbol} share={marketsBy(plug).get(p.market)?.group === 'stock'} />
                  <span>
                    <strong>{symbol}</strong> {p.side}{' '}
                    {scenario ? (
                      <small>{target(p.market) ? exitWord(target(p.market)?.ends) : 'Unknown'}</small>
                    ) : (
                      <>
                        <span className="risk-move">
                          {p.side === 'long' ? '−' : '+'}
                          {percent}%
                        </span>
                        <small>
                          {reasons(p, dangers)}
                          {ends(liquidated)}
                        </small>
                      </>
                    )}
                  </span>
                </button>
                <span className="risk-value">
                  <b className={tone(change)}>{change === null ? 'Unknown' : cash(change, true)}</b>
                  {scenario ? null : repairFor(p.market)}
                </span>
              </div>
            );
          })}
        </div>
      )}
      <p className="risk-note">
        {scenario ? (
          <>
            {'From now · before fees'}
            {forecast?.answer.unsure ? ' · Liquidations are possible' : ''}
            {forecast?.answer.worst != null ? ' · Worst change ' + cash(forecast.answer.worst, true) : ''}
          </>
        ) : (
          <>
            {updating ? 'Last reading' : 'From now'} · one trade at a time · before fees{limited ? ' · Incomplete margin or stop data' : ''}
            {rows.some((r) => r.liquidated.length) ? ' · The exchange could keep more' : ''}
          </>
        )}
      </p>
    </>
  );
}
