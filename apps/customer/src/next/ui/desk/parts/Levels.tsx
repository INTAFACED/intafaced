import { nearestOf } from '../../../base/distance.ts';
import { waitingSize } from '../../../base/waiting-size.ts';
import { useMemo, useRef, useState, type CSSProperties } from 'react';
import type { Dec, Market, Order, Position } from '../../../plug';
import { ifClosed } from '../../../base/at-price';
import { cmp, isDec } from '../../../base/dec';
import { cash, makes, Pair, price, tone, useFeed, usePlug, useShell, val } from '../core';
import { losesAt, winsAt } from '../../../base/exits';
import { stopCap } from '../../../base/stop-words';
import { PriceStudy, usePricePoint } from './PriceStudy';
import { coverage } from '../protection';
import { shifted, type Plan } from './plan';

// Both count a new trade as its review leads with: a typed risk from the worst entry, every other size from the book price.
// On an addition, filled covers only the new order and cannot stand for the whole trade.
export function studyExits(t: Plan, v = t.preview) {
  if (v?.effect !== 'opens' || !v.filled) return v;
  return { ifStop: losesAt(t.draft, v), ifTarget: winsAt(v) };
}

/** Ask the account at each price. It can hit a stop or liquidation on the way there. The whole trade counts, as in the review and beside the size. */
export function atPrice(t: Plan, id: string, value: Dec) {
  if (t.pos?.guardsRead === 'unknown' || t.pos?.guardsRead === 'old') return undefined;
  const r = t.p.whatIf({ [id]: value }).positions.find((r) => r.market === id);
  return r && { ...r, profit: ifClosed(r) };
}
/** So many orders say what the trade makes at their price. Each asks the whole account, and with a thousand the page stood still at every new price. */
const NEAREST = 8;
export function AtLevels({ m, t }: { m: Market; t: Plan }) {
  const study = usePricePoint();
  const { at } = useShell(),
    orders = useFeed(usePlug().orders),
    pos = t.pos;
  const [expanded, expand] = useState(false),
    readOnly = t.p.mode === 'watching';
  const allOrders = val(orders);
  const marketOrders = useMemo(
    () => (allOrders ?? []).filter((o) => o.market === m.id && o.kind === 'limit' && !o.waitsFor),
    [allOrders, m.id],
  );
  // Orders at one price are one row, whatever their number.
  const prices = useMemo(() => {
    const at = new Map<Dec, { at: Dec; side: Order['side'] }>();
    for (const { price, side } of marketOrders) if (price && !at.has(price)) at.set(price, { at: price, side });
    return [...at.values()];
  }, [marketOrders]);
  const marketOrdersKey = marketOrders.map((o) => `${o.id}:${o.side}:${o.price}:${o.size}:${waitingSize(o)}`).join('|');
  // One order or several: both have a stop, a target and an entry of their own.
  const opens = t.draft?.do === 'open' || t.draft?.do === 'ladder' ? t.draft : null;
  const exits = studyExits(t);
  const draftKey = opens
    ? `${JSON.stringify(opens)}|${t.kind}|${t.ref ?? ''}|${t.preview?.price ?? ''}|${t.preview?.size ?? ''}|${t.preview?.effect ?? ''}|${exits?.ifStop ?? ''}|${exits?.ifTarget ?? ''}|${t.preview?.problems.some((x) => x.weight === 'stops') ? 1 : 0}`
    : `${t.kind}|${t.ref ?? ''}`;
  // With a trade open no row stands at the last price, the index, the bid or the ask, and those change ten times as often as the mark.
  const quoteKey = pos
    ? `${t.quote?.mark ?? ''}|${t.quote?.high24h ?? ''}|${t.quote?.low24h ?? ''}`
    : `${t.quote?.mark ?? ''}|${t.quote?.last ?? ''}|${t.quote?.index ?? ''}|${t.quote?.high24h ?? ''}|${t.quote?.low24h ?? ''}|${t.quote?.ask ?? ''}|${t.quote?.bid ?? ''}`;
  const rowsKey = `${marketOrdersKey}#${draftKey}#${quoteKey}`;
  type LevelRow = { key: string; name: string; value: Dec; profit?: Dec | null; result?: string; moveOnly: boolean; scenario?: boolean };
  const rowsCache = useRef<{
    key: string;
    m: Market;
    pos: Position | undefined;
    orders: readonly Order[] | undefined;
    p: Plan['p'];
    rows: LevelRow[];
    first: LevelRow[];
  } | null>(null);
  let rows: LevelRow[];
  let first: LevelRow[];
  if (
    rowsCache.current &&
    rowsCache.current.key === rowsKey &&
    rowsCache.current.m === m &&
    rowsCache.current.pos === pos &&
    rowsCache.current.orders === allOrders &&
    rowsCache.current.p === t.p
  ) {
    rows = rowsCache.current.rows;
    first = rowsCache.current.first;
  } else {
    const out: LevelRow[] = [];
    const seenKeys = new Map<string, number>();
    function point(name: string, value?: Dec | null, profit?: Dec | null, scenario = false) {
      if (!value || out.some((r) => cmp(r.value, value) === 0)) return;
      const result = pos && profit === undefined ? atPrice(t, m.id, value) : null;
      const n = seenKeys.get(name) ?? 0;
      seenKeys.set(name, n + 1);
      out.push({
        key: n ? `${name}#${n}` : name,
        name,
        value,
        profit: profit ?? result?.profit,
        result: result?.ends ?? undefined,
        moveOnly: !!result && result.whole == null,
        scenario,
      });
    }
    if (pos) {
      const stop = coverage(pos),
        target = coverage(pos, 'target');
      if (target.full) point('Take profit', target.trigger);
      if (stop.full) point(stopCap(pos.side), stop.trigger);
      point('Entry', pos.entry);
      point('Break-even', pos.breakEven);
      point('24h high', t.quote?.high24h);
      point('24h low', t.quote?.low24h);
      point('Liquidation', pos.liquidation);
    } else if (opens) {
      if (opens.stop !== 'none') point(stopCap(opens.side), opens.stop, exits?.ifStop);
      if (opens.target !== 'none') point('Take profit', opens.target, exits?.ifTarget);
    }
    if (opens?.do === 'ladder') point('Average', t.preview?.average);
    else if (t.kind === 'limit' && t.draft) point('Limit', t.ref);
    point('Mark', t.quote?.mark);
    for (const o of t.quote?.mark ? nearestOf(prices, t.quote.mark, NEAREST) : prices.slice(0, NEAREST))
      point(o.side === 'buy' ? 'Buy limit' : 'Sell limit', o.at);
    if (!pos) {
      point('Last', t.quote?.last);
      point('Index', t.quote?.index);
      point('24h high', t.quote?.high24h);
      point('Ask', t.quote?.ask);
      point('Bid', t.quote?.bid);
      point('24h low', t.quote?.low24h);
      const mark = t.quote?.mark;
      if (mark && t.draft?.do === 'open' && t.preview?.price) {
        // These are alternative exit prices, not a prediction beyond the chosen stop.
        for (const factor of ['1.05', '1.025', '1.01', '0.99', '0.975', '0.95']) {
          const value = shifted(m, mark, factor);
          if (out.some((r) => cmp(r.value, value) === 0)) continue;
          if (past(t, value, t.draft.stop) || past(t, value, t.draft.target)) continue;
          const profit = returnsAt(m, t, value)[1];
          if (profit != null) point((+factor > 1 ? '+' : '−') + Math.abs(Math.round((+factor - 1) * 1000) / 10) + '%', value, profit, true);
        }
      }
    }
    // Compact tickets keep as many useful rows as they can show in full, ranked in priority insertion order before sorting by price.
    first = out.filter((r) => r.profit != null);
    rows = [...out].sort((a, b) => cmp(b.value, a.value));
    rowsCache.current = { key: rowsKey, m, pos, orders: allOrders, p: t.p, rows, first };
  }
  if (!rows.length || (readOnly && !first.length)) return null;
  // A missing trade history or fee rate leaves only the price move. A multi-fill path can lack a rate on just one row.
  const beforeCosts = first.some((r) => r.moveOnly);
  const mixed = beforeCosts && first.some((r) => !r.moveOnly);
  return (
    <div
      className={'levels ladderStudy' + (expanded ? ' expanded' : '')}
      style={{ '--visible-levels': Math.min(5, first.length) } as CSSProperties}
      onPointerOver={study.show}
      onPointerLeave={study.clear}
      onFocus={study.show}
      onBlur={study.clear}
      onScroll={study.clear}
    >
      {study.point && <PriceStudy point={study.point} m={m} />}
      <Pair
        name={
          <>
            <b className="studyTitle">At each level</b>
            <button className="studyToggle" type="button" aria-expanded={expanded} onClick={() => expand(!expanded)}>
              At each level {expanded ? '−' : '+'}
            </button>
          </>
        }
      >
        <small>
          {beforeCosts
            ? mixed
              ? '* Price move only · before costs'
              : 'Price move only · before costs'
            : pos
              ? pos.taken != null
                ? 'Whole trade, after fees'
                : 'From entry, after fees'
              : readOnly
                ? 'Market'
                : 'Try exit · net'}
        </small>
      </Pair>
      {rows.map((r) => (
        <button
          type="button"
          key={r.key}
          data-price={r.value}
          data-rank={first.indexOf(r) + 1}
          title={
            r.name === 'Break-even'
              ? 'Open profit here covers fees, funding and prior fills'
              : r.result
                ? 'Estimated result at ' + r.result
                : undefined
          }
          className={r.scenario ? 'rangeCase' : ''}
          disabled={readOnly}
          onClick={() => at(r.value, m.id)}
        >
          <span>{r.name === 'Break-even' ? 'Costs covered' : r.name}</span>
          <span>{price(r.value, m)}</span>
          <span className={tone(r.profit)}>
            {mixed && r.moveOnly && '*'}
            {r.profit != null ? (t.p.replayAt !== undefined ? cash(r.profit, true) : makes(r.profit)) : pos ? 'Unknown' : ''}
          </span>
        </button>
      ))}
      {prices.length > NEAREST ? <small>{`Nearest ${NEAREST} of ${prices.length} order prices`}</small> : null}
      {pos ? (
        <small>{beforeCosts ? 'Price moves exclude fees, funding and earlier closes.' : 'Includes exits along the way'}</small>
      ) : rows.some((r) => r.scenario) ? (
        <small>Alternative exits, after fees</small>
      ) : null}
    </div>
  );
}
const past = (t: Plan, price: Dec, exit: string | undefined) =>
  !!exit && isDec(exit) && !!t.preview?.price && (cmp(exit, t.preview.price) < 0 ? cmp(price, exit) <= 0 : cmp(price, exit) >= 0);
export function returnsAt(m: Market, t: Plan, price: Dec) {
  const was = t.pos ? atPrice(t, m.id, price)?.profit : null;
  if (
    t.draft?.do !== 'open' ||
    !t.preview?.size ||
    !t.preview.price ||
    t.preview.effect === 'turns' ||
    t.preview.effect === 'shrinks' ||
    t.preview.effect === 'closes'
  )
    return [was, null] as const;
  const loss = cmp(price, t.preview.price) < 0 === (t.side === 'long');
  // Past its own stop or target the trade is over: from there on it makes what it made there.
  const exit = loss ? t.draft.stop : t.draft.target;
  const field = loss ? 'ifStop' : 'ifTarget';
  if (past(t, price, exit)) return [was, studyExits(t)?.[field]] as const;
  const trial = t.p.preview({
    ...t.draft,
    size: { in: 'base', amount: t.preview.size },
    stop: loss ? price : 'none',
    target: loss ? 'none' : price,
  });
  // Too little money for the order is said once, over the button; what it would make at each price stays true.
  const poor = t.preview.problems.some((x) => x.weight === 'stops');
  return [was, !poor && trial.problems.some((x) => x.weight === 'stops') ? null : studyExits(t, trial)?.[field]] as const;
}
