import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { clockTime } from '../../../shared/time.ts';
import { boxOf } from '../../base/size.ts';
import { coverOf, lateSays, shareCovered } from '../../base/cover.ts';
import { noStopStatus, stopCap, stopNoun } from '../../base/stop-words.ts';
import { day, hour } from '../../base/locale.ts';
import { oldSince } from '../../base/old.ts';
import { billGoes } from '../../base/bill-due.ts';
import { NOT_YET, someRead } from '../../base/known.ts';
import { shortOf } from '../../base/use-real.ts';
import { veil } from '../../base/veil.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import { fromMinor } from '../../base/bank-amount.ts';
import { abs, cmp } from '../../base/dec.ts';
import { rupiah } from '../../base/rupiah.ts';
import { sumInCents } from '../../get-paid/sum.ts';
import { DEFAULT_MOVE } from '../../base/asked-move.ts';
import { byLoss } from '../../base/trade-risk.ts';
import type { Danger, Position } from '../../plug.ts';
import { baseOf, coinOf, isAsked, known, type Need } from '../columns/trail.ts';
import { Face, HouseIs, marketsBy, useKnown, useOpen, usePlug, useSomeRead } from '../columns/kit.tsx';
import { cash, pct, tone } from '../columns/figure.ts';
import { useLeft } from '../columns/left.ts';
import { useScenario, exitWord } from './scenario.tsx';
import { useReading } from './reading.tsx';
import { useWalletNeed } from '../wallet/need.ts';
import './trade-risks.css';

// Keep order replies and money separate. Give each trade one route to a repair,
// with stop protection taking priority over a general link to the coin.
export function useTradeNeeds(all: readonly Need[], positions: readonly Position[] | null) {
  const markets = new Set(positions?.map((p) => p.market));
  const repairs = new Map<string, Need>();
  const need = all.filter((n) => {
    if (!n.market || n.page.k === 'lost' || isAsked(n) || !markets.has(n.market)) return true;
    if (!repairs.has(n.market) || n.page.k === 'exit' || n.act === 'Cover it') repairs.set(n.market, n);
    return false;
  });
  // A refresh can take the repair away before it brings the orders back.
  // Never mistake that interval, or a missing stop action, for an all-clear.
  const plug = usePlug();
  // Account owns the decision. Home only points to it, never from a practice copy or a previous reading.
  const reading = useReading();
  const standing = usePart((!reading && plug.person?.standing) || NOT_YET, (s) => s.is);
  const plan = useLive((standing.is === 'known' && standing.value === 'open' && plug.payPlan) || NOT_YET);
  const hidden = useSyncExternalStore(veil.watch, veil.on);
  if (plan.is === 'known') {
    for (const bill of plan.value.bills ?? []) {
      if (billGoes(bill).is !== 'asks') continue;
      need.push({
        id: `need:bill:${bill.id}`,
        market: null,
        words: hidden || !bill.name ? 'Bill' : bill.name,
        cost: null,
        says: 'Unpaid during the freeze',
        act: 'Review',
        page: { k: 'account' },
      });
    }
  }
  const asks = useSomeRead((!reading && plug.cardAsks) || NOT_YET);
  const backs = useSomeRead((!reading && plug.shopAsks) || NOT_YET);
  const waits = useSomeRead((!reading && plug.backsWait) || NOT_YET);
  const { leave } = useContext(HouseIs);
  // First, because somebody stands at a till and the question ends by itself.
  need.unshift(
    ...backs.map((ask) => ({
      id: `need:refund:${ask.id}`,
      market: null,
      words: hidden
        ? `${ask.by} asks for a refund`
        : `${ask.by} asks to give ${ask.till ? cash(fromMinor(ask.minor)) : rupiah(ask.minor)} back`,
      cost: null,
      says: 'Give it back or decline',
      act: 'Answer',
      page: { k: 'account' } as const,
      press: () => leave?.({ room: 'more', part: `${ask.till ? 'till' : 'shop'}/${ask.sale}` }),
    })),
    ...asks.map((ask) => ({
      id: `need:card:${ask.id}`,
      market: null,
      words: hidden ? `@${ask.who} asks to use your card` : `@${ask.who} asks for ${cash(ask.amount)}`,
      cost: null,
      says: `${ask.payee} · answer by ${clockTime(ask.until)}`,
      act: 'Answer',
      page: { k: 'account' } as const,
      press: () => leave?.({ room: 'more', part: 'card' }),
    })),
  );
  for (const one of waits) {
    const time = clockTime(one.until);
    need.push({
      id: `need:back:${one.back}`,
      market: null,
      words: hidden ? 'A refund isn’t sent yet' : `Refund of ${sumInCents(one.amount)} not sent yet`,
      cost: null,
      says: one.byItself
        ? `Sends while the app is open, until ${time}`
        : one.final
          ? `Send it from your wallet until ${time}`
          : `Send it once the sale is confirmed, until ${time}`,
      act: 'Review',
      page: { k: 'account' },
      press: () => leave?.({ room: 'more', part: `get-paid/paid-${one.code}.${one.payment}` }),
    });
  }
  const moves = useSomeRead((!reading && plug.intoWaits) || NOT_YET);
  const left = useLeft(plug);
  for (const { id, wallet: to, counts } of moves) {
    if (left.isIntoSeen(id)) continue;
    const at = Date.parse(counts);
    need.push({
      id: `need:into:${id}`,
      market: null,
      words: 'Your sales go to another wallet',
      cost: null,
      says: `${shortOf(to)} from ${day(at)}, ${hour(at)}`,
      act: 'Stop or go on',
      page: { k: 'account' },
      press: () => {
        left.seeInto(id);
        leave?.({ room: 'more', part: 'get-paid/into' });
      },
    });
  }
  const wallet = useWalletNeed(plug, !!reading);
  if (wallet) need.push(wallet);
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
  usePart<unknown, boolean>(plug.orders, () => true);
  usePart<unknown, boolean>(plug.dangers, () => true);
  /** As calm as it was when it was read last, and nobody can say now. The card stays, and says so. */
  const unsure =
    !repairs.size &&
    positions !== null &&
    positions.every((p) => p.guardsRead === 'old' || coverOf(p).is === 'whole') &&
    oldSince(plug.positions, plug.orders, plug.dangers, positions.length ? plug.account : undefined) !== null;
  return { need, repairs, calm, unsure };
}

function reasons(p: Position, dangers: readonly Danger[], track = false) {
  const cover = coverOf(p);
  const cap = stopCap(p.side);
  const noun = stopNoun(p.side);
  const parts = [
    cover.is === 'part'
      ? `${cap} covers ${shareCovered(cover, p.size)}`
      : cover.is === 'none'
        ? noStopStatus(p.side)
        : cover.is === 'whole'
          ? `${cap} set`
          : cover.is === 'late'
            ? lateSays(p)
            : cover.is === 'unsure'
              ? `${cap} may not hold`
              : cover.is === 'fired'
                ? `${cap} still filling`
                : `${cap} unknown`,
  ];
  if (p.room !== null && cmp(p.room, '0.1') <= 0) parts.push('Liquidation ' + pct(p.room, 1, false) + ' away');
  for (const d of dangers) {
    if (d.market !== p.market || d.draft) continue;
    if (d.kind === 'weekend' || d.kind === 'closed market') parts.push('May jump at open');
    if (d.kind === 'funding') parts.push('High funding');
    if (d.kind === 'crash') parts.push('Sharp move');
    if (d.kind === 'stop' && d.fix) parts.push(`Large loss at ${noun}`);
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

// Ordinary Home listens here, so that a price change needn't redraw all its charts.
function LiveRisks({ onLead, repairs, inTrades }: Choice) {
  const plug = usePlug(),
    open = useOpen(),
    positions = useKnown(plug.positions),
    orders = useKnown(plug.orders),
    account = useKnown(plug.account);
  const rows = useMemo(() => byLoss(orders && account ? plug.whatIf : null, positions ?? []), [plug, positions, orders, account]);
  const [pinned, pin] = useState<string>();
  const lead = rows.find((x) => x.trade.market === pinned) ?? rows[0];
  const market = lead?.trade.market;
  const ready = plug.positions.read().is === 'known' && plug.orders.read().is === 'known' && plug.account.read().is === 'known';
  useEffect(() => {
    if (ready && market) {
      pin(market);
      onLead?.(market);
    }
  }, [ready, market, onLead]);
  if (!rows.length) return <p className="words">Loading positions…</p>;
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

// A warning can wrap. End the scroll area just after the last complete trade
// that fits, measuring again on a resize or a change in the order of trades.
function useRiskRows(order: string) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const fit = () => {
      const limit = parseFloat(getComputedStyle(el).maxHeight);
      let height = 0;
      for (const row of el.children) {
        const next = height + boxOf(row).height;
        if (height && next > limit) break;
        height = next;
      }
      el.style.height = height ? height + 'px' : '';
    };
    fit();
    const observer = new ResizeObserver(fit);
    for (const row of el.children) observer.observe(row);
    window.addEventListener('resize', fit);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [order]);
  return list;
}

function Comparison({
  updating = false,
  repairs,
  inTrades,
  rows,
  percent,
  chosen,
  lead: worst,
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
    left = useLeft(plug),
    dangers = (useKnown(plug.dangers) ?? []).filter((d) => !left.isLeft(d));
  const scenario = useScenario();
  const forecast = scenario?.result;
  const target = (id: string) => forecast?.ends.get(id);
  const reading = useReading();
  // The sentence above says it already when it doesn't know either. Until its figures are here it says nothing.
  const above = !!reading?.there && !reading.empty && reading.answer?.unsure === true,
    limited = !above && rows.some((r) => r.unsure);
  const asked = (row: Rows[number]) => scenario?.only?.markets.includes(row.trade.market) === true;
  const all = scenario ? rows.map((row) => ({ ...row, change: target(row.trade.market)?.change ?? null })) : rows;
  // Asked about one price, its trade stands first: the others keep their order and their figures below it.
  const shown = scenario?.only ? [...all.filter(asked), ...all.filter((row) => !asked(row))] : all;
  const lead = scenario?.only ? rows.find(asked) : worst;
  /** The orders that wait and open a trade on the way: the figure above the rows counts them, so they are rows as well. */
  const opens = (forecast?.answer.opened ?? []).map((one) => ({ ...one, change: one.profit === null ? null : target(one.market)!.change }));
  const list = useRiskRows(inTrades ? '' : [...shown.map((row) => row.trade.market), ...opens.map((one) => one.market)].join('|'));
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
                  ? repairs.size + ' items to review'
                  : repairs.size
                    ? '1 item to review'
                    : 'Open risk'}
          </h2>
          <span>{scenario ? cash(forecast?.parts.trades, true) : percent + '% against each trade'}</span>
        </div>
      ) : null}
      {!updating && lead && lead.change !== null && cmp(lead.change, '0') < 0 ? (
        scenario ? (
          <p className="risk-lead">
            {baseOf(plug, lead.trade.market)} {lead.trade.side} ·{' '}
            {target(lead.trade.market) ? exitWord(target(lead.trade.market)?.ends, lead.trade.side) : 'Unknown'}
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
        <div className="risk-rows" ref={list}>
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
                      <small>{target(p.market) ? exitWord(target(p.market)?.ends, p.side) : 'Unknown'}</small>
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
          {opens.map(({ market, ends, change }) => {
            const ord = someRead(plug.orders.read()).find((o) => o.market === market && !o.closesOnly);
            const ordSide = ord ? (ord.side === 'buy' ? 'long' : 'short') : undefined;
            return (
              <div key={market} className="risk-row">
                <button className="risk-pick" type="button" onClick={() => open('', coinOf(plug, market))}>
                  <Face of={baseOf(plug, market)} share={marketsBy(plug).get(market)?.group === 'stock'} />
                  <span>
                    <strong>{baseOf(plug, market)}</strong> order that waits{' '}
                    <small>{change === null ? 'Not counted' : ends ? exitWord(ends, ordSide) : 'Fills'}</small>
                  </span>
                </button>
                <span className="risk-value">
                  <b className={tone(change)}>{change === null ? 'Unknown' : cash(change, true)}</b>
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
            {updating ? 'Last reading' : 'From now'} · one trade at a time · before fees
            {limited ? ` · Some margins or stop losses can’t be read` : ''}
            {rows.some((r) => r.joins) ? ' · With the orders that fill on the way' : ''}
            {rows.some((r) => r.liquidated.length) ? ' · The exchange could keep more' : ''}
          </>
        )}
      </p>
    </>
  );
}
