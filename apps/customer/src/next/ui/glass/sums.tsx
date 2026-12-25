/** What a sentence would do, in a few figures: the strip on the Mac and the panel on the phone say the same. */
import { isUnread } from '../columns/can.ts';
import { useContext, type JSX, type ReactNode } from 'react';
import { add, neg, sub } from '../../base/dec.ts';
import { STOP_SAYS, stopOf, targetOf, aheadAt } from '../../base/exits.ts';
import { useLive } from '../../base/use-live.ts';
import type { Dec, Draft, Plug, Preview } from '../../plug.ts';
import type { Where } from '../../plug/money.ts';
import { costs, gets, makes } from '../columns/cents.ts';
import { cash, many, marketsBy, plain, priced, tone, useMarket, usePlug } from '../columns/kit.tsx';
import { arrives } from '../columns/sure.tsx';
import { feeAhead } from '../columns/outcome.ts';
import { baseOf, known, type Page } from '../columns/trail.ts';
import { forced } from '../../base/if-moved.ts';
import { dollars } from '../sheet/figures.ts';
import { REACH } from '../sheet/moment.ts';
import { useCounted } from '../columns/state.tsx';
import { ifAll, readNow, type If } from '../sheet/rows.ts';
import { useOnLayout } from '../columns/kept.ts';
import { WouldIs, wouldOf, type Then } from './would.ts';

const BEND_SAMPLES = 41;
function sameBend(a: (move: number) => number, b: (move: number) => number): boolean {
  let peak = 1;
  let diff = 0;
  for (let i = 0; i < BEND_SAMPLES; i++) {
    const m = -REACH + (i / (BEND_SAMPLES - 1)) * 2 * REACH,
      va = a(m),
      vb = b(m);
    const absMax = Math.max(Math.abs(va), Math.abs(vb));
    if (absMax > peak) peak = absMax;
    const d = Math.abs(va - vb);
    if (d > diff) diff = d;
  }
  return diff < Math.max(0.05, peak * 0.005);
}
function sameMap<K, V>(a: ReadonlyMap<K, V>, b: ReadonlyMap<K, V>, eq: (x: V, y: V) => boolean): boolean {
  if (a.size !== b.size) return false;
  for (const [k, v] of a) {
    if (!b.has(k) || !eq(v, b.get(k)!)) return false;
  }
  return true;
}
function sameThen(a: Then, b: Then): boolean {
  return (
    a.key === b.key &&
    a.total === b.total &&
    a.bend === b.bend &&
    sameMap(
      a.trades,
      b.trades,
      (x, y) =>
        x.side === y.side &&
        x.size === y.size &&
        x.value === y.value &&
        x.brings === y.brings &&
        x.stop === y.stop &&
        x.target === y.target &&
        x.fresh?.market === y.fresh?.market &&
        x.fresh?.leverage === y.fresh?.leverage,
    ) &&
    sameMap(a.coins, b.coins, (x, y) => x.amount === y.amount && x.value === y.value) &&
    sameMap(a.cash, b.cash, (x, y) => x === y)
  );
}

/** The words can stay the same while the price changes. Show the figures of this answer on Home until the answer leaves. */
function useProjection(plug: Plug, page: Page, inputs: readonly unknown[], preview?: Preview): void {
  const would = useContext(WouldIs);
  useOnLayout([would], () => () => would.say(null));
  useOnLayout([would, plug, JSON.stringify(page), ...inputs], () => {
    const next = wouldOf(plug, page, preview);
    const prev = would.read();
    // Preserve the prior `bend` closure on quote-only ticks when the curve hasn't meaningfully moved,
    // so `useLean` does not restart a 60Hz easing loop on every quote update.
    if (prev && next && prev.key === next.key && sameBend(prev.bend, next.bend)) {
      const kept: Then = { ...next, bend: prev.bend };
      if (sameThen(prev, kept)) return;
      would.say(kept);
      return;
    }
    would.say(next);
  });
}

const AT: Record<Where, string> = { wallet: 'in your wallet', trading: 'in trading', spending: 'to spend' };
/** What lies in one place before and after: only the thing that moves, so that nobody reads the coins beside it as dollars. */
export function lies(plug: Plug, asset: string, where: Where, by: Dec): { name: string; before: Dec; after: Dec } | null {
  const all = (known(plug.holdings.read()) ?? []).filter((h) => h.asset === asset && h.where === where && !h.onItsWay);
  if (!all.length && (by.startsWith('-') || isUnread(plug, where, asset))) return null;
  const before = all.reduce<Dec>((n, h) => add(n, h.amount), '0'),
    after = by.startsWith('-') ? sub(before, neg(by)) : add(before, by);
  return { name: `${asset === 'USDC' ? 'Dollars' : asset} ${AT[where]}`, before, after: after.startsWith('-') ? '0' : after };
}

export const Pair = ({ name, children, t }: { name: string; children: ReactNode; t?: string }): JSX.Element => (
  <div>
    <dt>{name}</dt>
    <dd className={t}>{children}</dd>
  </div>
);
/** What a stop or a target makes. In the seconds before the exchange has said its fee, that is the move of the price alone, and it says so. */
export const Makes = ({ of, bare }: { of: Dec | null; bare: Dec | null | undefined }): JSX.Element => (
  <>{of === null && bare ? `${makes(bare)} before fees` : makes(of)}</>
);
/** The same as one row of figures, for the strip. */
export function DraftSum({ draft }: { draft: Draft }): JSX.Element {
  const plug = usePlug(),
    market = 'market' in draft && draft.market ? draft.market : null,
    m = useMarket(market ?? undefined);
  const quote = useLive(plug.quote(market ?? '')),
    account = useLive(plug.account),
    positions = useLive(plug.positions),
    v = plug.preview(draft),
    trouble = v.problems.find((p) => p.weight === 'stops') ?? v.problems[0],
    b = market ? baseOf(plug, market) : '',
    what = draft.do,
    stop = stopOf(v),
    target = targetOf(v),
    far = aheadAt(v, 'stop'),
    near = aheadAt(v, 'target');
  useProjection(plug, { k: 'sure', draft }, [m, quote, account, positions], v);
  return (
    <>
      {trouble ? <p className="a-words warn">{plain(trouble.words)}</p> : null}
      <dl className="a-sum">
        {v.size && what !== 'protect' ? (
          <Pair name="Size">
            {many(v.size, 5)} {b}
          </Pair>
        ) : null}
        {v.value && what !== 'protect' ? <Pair name="Worth">{cash(v.value)}</Pair> : null}
        {v.price && what !== 'protect' ? (
          <Pair name={'kind' in draft && draft.kind === 'limit' ? 'Your price' : 'Price now'}>{priced(m, v.price)}</Pair>
        ) : null}
        {v.earns ? (
          <Pair name="It brings" t={tone(v.earns.amount)}>
            {makes(v.earns.amount)}
          </Pair>
        ) : null}
        {stop.at ? (
          <Pair
            name={far ? STOP_SAYS.ahead('stop', priced(m, stop.at)) : STOP_SAYS.at(priced(m, stop.at))}
            t={tone(stop.makes ?? v.bare?.stop)}
          >
            <Makes of={stop.makes} bare={v.bare?.stop} />
          </Pair>
        ) : null}
        {stop.near ? (
          <Pair name={STOP_SAYS.opened(priced(m, v.price))} t={tone(stop.near)}>
            {makes(stop.near)}
          </Pair>
        ) : null}
        {stop.reach ? (
          <Pair name={STOP_SAYS.reach(priced(m, stop.reach.price))} t={tone(stop.reach.makes)}>
            {makes(stop.reach.makes)}
          </Pair>
        ) : null}
        {stop.whole ? (
          <Pair name="Whole trade, stopped" t={tone(stop.whole)}>
            {makes(stop.whole)}
          </Pair>
        ) : null}
        {target.at ? (
          <Pair
            name={near ? STOP_SAYS.ahead('target', priced(m, target.at)) : `Target ${priced(m, target.at)}`}
            t={tone(target.makes ?? v.bare?.target)}
          >
            <Makes of={target.makes} bare={v.bare?.target} />
          </Pair>
        ) : null}
        {v.fee ? <Pair name="Fee">{costs(v.fee)}</Pair> : null}
        {v.arrives ? <Pair name="You get">{arrives(v.arrives)}</Pair> : null}
      </dl>
    </>
  );
}
/** From when the figures of `DraftSum` count. It listens as they do: the sentence stays while a figure can still turn from one into the other. */
export function EndsFoot({ draft }: { draft: Draft }): JSX.Element {
  const plug = usePlug();
  useLive(plug.quote('market' in draft && draft.market ? draft.market : ''));
  useLive(plug.account);
  useLive(plug.positions);
  const v = plug.preview(draft);
  if (aheadAt(v, 'stop') !== null || aheadAt(v, 'target') !== null)
    return <>What the trade still brings there is counted from the price of now. Nothing is sent yet.</>;
  if (stopOf(v).makes === null && targetOf(v).makes === null) return <>Nothing is sent yet.</>;
  return <>What the trade makes there is counted from where you got in. Nothing is sent yet.</>;
}
export function MoneySum({ page }: { page: Extract<Page, { k: 'suremoney' | 'suresell' }> }): JSX.Element | null {
  const plug = usePlug();
  const holdings = useLive(plug.holdings);
  useProjection(plug, page, [holdings]);
  if (page.k === 'suresell') {
    const x = plug.money?.sale?.look(page.ask);
    return x ? (
      <>
        {x.problem ? <p className="a-words warn">{plain(x.problem)}</p> : null}
        <dl className="a-sum">
          <Pair name="You sell">
            {many(x.amount ?? '0', 5)} {x.asset}
          </Pair>
          <Pair name="Price now">{x.price ? many(x.price, 6) : '–'}</Pair>
          <Pair name="You get" t="up">
            {gets(x.gets)}
          </Pair>
          <Pair name="Fee">{costs(x.fee)}</Pair>
          <Pair name="You keep">
            {many(x.left ?? '0', 5)} {x.asset}
          </Pair>
        </dl>
      </>
    ) : null;
  }
  const v = plug.money?.preview(page.draft),
    d = page.draft,
    trouble = v?.problems.find((p) => p.weight === 'stops') ?? v?.problems[0],
    sum = (x: string | null | undefined): string => (!x ? '–' : d.asset === 'USDC' ? cash(x) : `${many(x, 5)} ${d.asset}`),
    rest = v?.amount ? lies(plug, d.asset, d.from, neg(v.amount)) : null;
  if (!v) return null;
  return (
    <>
      {trouble ? <p className="a-words warn">{plain(trouble.words)}</p> : null}
      <dl className="a-sum">
        <Pair name="Leaves">{sum(v.amount)}</Pair>
        <Pair name="Fee">{feeAhead(v)}</Pair>
        <Pair name="Arrives" t="up">
          {sum(v.arrives)}
        </Pair>
        {v.takes ? <Pair name="Takes about">{v.takes < 90 ? `${v.takes} s` : `${Math.round(v.takes / 60)} min`}</Pair> : null}
        {rest ? <Pair name={`${rest.name} then`}>{sum(rest.after)}</Pair> : null}
      </dl>
    </>
  );
}
/** What a move of every price would do, in the same figures as the big line. */
export function WhatSum({ move }: { move: number }): JSX.Element {
  const plug = usePlug(),
    owns = known((plug.seen ?? plug).holdings.read())?.filter((h) => !h.aside && h.asset !== 'USDC'),
    // A coin without a price now isn't in the sum. Before any of it is read there is no sum, and never a nought.
    bare = owns?.filter((h) => h.value === null) ?? [],
    counted = useCounted(),
    unread = counted !== 'all' || !owns || (bare.length > 0 && bare.length === owns.length),
    wait = counted === 'unread' ? 'Can’t be read now' : 'Reading…',
    // What ends or fills on the way is said with the sum it belongs to, and not alone.
    x: If = counted === 'all' ? ifAll(plug, readNow(plug), move) : { move, change: 0, trades: 0, ends: [], own: [], unsure: false },
    of = (e: string): string =>
      x.ends
        .filter((q) => q.ends === e)
        .map((q) => baseOf(plug, q.market))
        .join(', '),
    stops = [of('stop'), ...ownAt(x.own, 'stop')].filter(Boolean).join(', '),
    targets = [of('target'), ...ownAt(x.own, 'target')].filter(Boolean).join(', '),
    gone = forced(of('liquidation') ? [of('liquidation')] : [], x.unsure),
    fills = onTheWay(plug, x.ends, x.own),
    // In whole dollars, as the big line says it. The third is what is left between the other two, so that they add up.
    [all, trades] = [Math.round(x.change), Math.round(x.trades)],
    sum = (v: number): string => dollars(v, 0, true);
  useLive(plug.account);
  useLive((plug.seen ?? plug).holdings);
  return (
    <dl className="a-sum">
      <Pair name="Everything, before fees" t={unread ? '' : tone(String(all))}>
        {unread ? wait : sum(all)}
      </Pair>
      <Pair name="Your trades" t={counted === 'all' ? tone(String(trades)) : ''}>
        {counted === 'all' ? sum(trades) : wait}
      </Pair>
      <Pair name="Your coins" t={unread ? '' : tone(String(all - trades))}>
        {unread ? wait : sum(all - trades)}
      </Pair>
      {!unread && bare.length ? <Pair name="No price now, not counted">{bare.map((h) => h.asset).join(', ')}</Pair> : null}
      {stops ? <Pair name="End at their stop">{stops}</Pair> : null}
      {targets ? <Pair name="Reach their target">{targets}</Pair> : null}
      {fills ? <Pair name="Fill on the way">{fills}</Pair> : null}
      {gone ? (
        <Pair name="Closed by force" t="down">
          {gone}
        </Pair>
      ) : null}
      {x.worst != null ? (
        <Pair name="At worst" t="down">
          {sum(Math.round(x.worst))}
        </Pair>
      ) : null}
    </dl>
  );
}
/** What fills before the prices are there: "BTC buy at 46,860". A stop or a target that closes only a part stands here too, because the trade doesn’t end at it. */
export const onTheWay = (plug: Plug, ends: If['ends'], own: If['own']): string => {
  const at = (market: string | null, price: Dec): string => priced(market ? (marketsBy(plug).get(market) ?? null) : null, price);
  return [
    ...ends.flatMap((e) =>
      (e.met ?? []).flatMap((x) => (x.what !== e.ends ? [`${baseOf(plug, e.market)} ${x.what} at ${at(e.market, x.price)}`] : [])),
    ),
    ...own.flatMap((c) =>
      c.met.flatMap((x) => (x.what === 'buy' || !c.ends ? [`${c.asset} coin, ${x.what} at ${at(c.market, x.price)}`] : [])),
    ),
  ].join(', ');
};
/** The coins that are all sold on the way there: at a stop, or by a sale that waited. */
export const ownAt = (own: If['own'], e: 'stop' | 'target'): string[] => own.flatMap((c) => (c.ends === e ? [`${c.asset} you own`] : []));
/** "what if everything falls 10%": the big line goes there by itself. Null for any other sentence, and beyond what it can show. */
export function whatIf(text: string): number | null {
  const m =
    /^\s*(?:what if|if)\s+(?:everything|all(?: prices)?|every price|the market|prices)\s+(?:(falls?|drops?|sinks?|crash(?:es)?|goes down|down|loses?)|(?:rises?|climbs?|goes up|up|gains?|moves?))?\s*(?:by\s+)?([+-]?\d+(?:\.\d+)?)\s*%?\s*$/i.exec(
      text,
    );
  if (!m) return null;
  const n = (Number(m[2]) / 100) * (m[1] ? -1 : 1);
  return Math.abs(n) <= 0.2 && n ? n : null;
}
