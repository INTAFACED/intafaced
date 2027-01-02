/** Shared helpers for what comes next, what everything is made of, and what happened. */
import type { Also } from '../../plug/also.ts';
import type { WalletOrder } from '../../plug/from-wallet.ts';
import { withOf } from '../pay/words.ts';
import { nameOf as walletName, waitsWell } from '../from-wallet/name.ts';
import { coinAtStops } from '../../base/if-moved.ts';
import { atStops } from '../../base/at-stops.ts';
import { coverOf, forAll, several, shareCovered } from '../../base/cover.ts';
import { stillGoes } from '../../base/fired.ts';
import { scheduleWords } from '../../base/spread.ts';
import { scheduledOrders, waitingSchedules } from '../../base/spread-orders.ts';
import { useScheduledOrders } from '../../base/use-scheduled-orders.ts';
import { stopNoun } from '../../base/stop-words.ts';
import { kindOf } from '../../base/also.ts';
import { alertStateLabel, alertStateShort, hasPlace, isOpen } from '../../base/alerts.ts';
import type { Alerts } from '../../plug/markets.ts';
import type { Elsewhere, Gap, Line, Move } from '../../plug/money.ts';
import { arrived, listedLine, makes } from './cents.ts';
import { memo, type JSX } from 'react';
import { add, apportion, cmp, isZero, mul, neg, toPixel } from '../../base/dec.ts';
import { missingOf } from '../../base/elsewhere.ts';
import { countedIn, inCents, placesRead, pricesRead, tenthsText } from '../../base/total.ts';
import { still, someRead } from '../../base/known.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import { orderMarket, waitLines } from '../../base/wait-lines.ts';
import type { Danger, Dec, Holding, Known, Live, MarketId, Owned, Plug, Position } from '../../plug.ts';
import {
  Away,
  Face,
  Left,
  Part,
  Price,
  Row,
  Sign,
  Since as Since0,
  WaitsAt,
  cash,
  many,
  marketsBy,
  seenOf,
  tone,
  usePlug,
  waitingOrder,
} from './kit.tsx';
import { Word, useAt } from './times.tsx';
import { baseOf, coinOf, idOf, known, placePage, type Page } from './trail.ts';

/** Coins in their own colour, so that the bar and the logos below it say the same. */
const COLORS: Record<string, string> = {
  USDC: '#2775ca',
  BTC: '#f7931a',
  ETH: '#7b8fe8',
  SOL: '#9d6bff',
  LINK: '#335dd2',
  XRP: '#aab4b8',
  SUI: '#4da2ff',
  AVAX: '#e84142',
  AAVE: '#a08bd8',
  ADA: '#3468d1',
  DOGE: '#c2a633',
  NEAR: '#00c08b',
  UNI: '#ff4b9b',
  DOT: '#e6007a',
  HYPE: '#72e0c4',
};

export interface Soon {
  id: string;
  near: number;
  market: MarketId | null;
  face: JSX.Element;
  name: string;
  more?: string;
  page: Page;
  at?: Dec;
  until?: number;
  /** It should have been there by now. */ late?: true;
  /** Counted from now: what lies ahead, and never what the whole trade makes from its entry. */
  brings: Dec | null;
  asset?: string;
}

/** An arrival can become known or late without the transfer changing state. */
export const moveLines = (moves: readonly Move[]): string =>
  JSON.stringify(moves.map((m) => [m.id, m.state, m.needs, m.arrives, m.late, m.expected, m.unread]));
const carried = (all: readonly Position[]): Dec | null =>
  all.reduce<Dec | null>((n, p) => (p.carry ? add(n ?? '0', p.carry.amount) : n), null);
// A remembered trigger may still be drawn with its time. It cannot promise what a sale would make now.
const coinAhead = (x: Owned): Dec | null => {
  if (x.stop?.ahead == null && x.stop?.result == null) return null;
  const sale = coinAtStops(x);
  return sale?.fees ? sale.change : null;
};
function tradeAhead(p: Position, what: 'stop' | 'target', dangers: Known<readonly Danger[]> | undefined): Dec | null {
  if (p.guardsRead !== 'known') return null;
  if (what === 'target') return p.target?.ahead ?? null;
  const there = atStops(p, dangers, null);
  return there?.fees ? there.own : null;
}
/** Extra sources of a waiting line, also when it appears without an order or position changing. */
function useOtherLines(plug: Plug): void {
  usePart(plug.money?.moves ?? (NONE as never), moveLines);
  usePart(plug.daily?.alerts ?? (NONE as never), (alerts: Alerts) =>
    JSON.stringify(alerts.list.map((a) => [a.id, a.market, a.state, a.price, a.on?.says, a.why])),
  );
  usePart(plug.waits ?? (NONE as never), waitLines);
  usePart(plug.money?.gaps ?? (NONE as never), (all: readonly Gap[]) => all.some((g) => g.id === 'trading' && !g.aside));
  useScheduledOrders(plug);
  usePart(plug.fromWallet?.items ?? (NONE as never), (all: readonly WalletOrder[]) =>
    JSON.stringify(all.filter((x) => x.stuck || waitsWell(x)).map((x) => [x.id, x.state, x.stuck?.is, x.price, x.times?.next])),
  );
  usePart(plug.also ?? (NONE as never), (all: Also) =>
    JSON.stringify([all.pays.map((x) => [x.id, x.amount, x.each?.length]), all.ideas.map((x) => [x.run.id, x.run.holds]), all.unread]),
  );
  usePart(plug.owned ?? (NONE as never), (coins: readonly Owned[]) =>
    JSON.stringify(coins.map((x) => [x.market, x.asset, x.stopsRead, x.stop?.trigger, x.stop?.covers, x.failed?.stop])),
  );
}
/** Home draws individual prices separately. Only redraw its list when a row changes. */
export function useSoonLines(plug: Plug): void {
  useOtherLines(plug);
  usePart(plug.orders, (all) => JSON.stringify(all.map((o) => [o.id, o.market, o.side, o.role, o.size, o.filled, o.price, o.trigger])));
  usePart(plug.positions, (all) =>
    JSON.stringify(
      all.map((p) => [
        p.market,
        p.size,
        p.guardsRead,
        p.stop?.trigger,
        p.stop?.covers,
        p.stop?.bare,
        p.target?.trigger,
        p.carry?.next,
        p.fired?.left,
        p.targetFired?.left,
        p.side,
      ]),
    ),
  );
}
/** Full lists also follow the distance to each order and the funding amounts. */
export function useSoon(): Soon[] {
  const plug = usePlug();
  useLive(plug.orders);
  useLive(plug.positions);
  useLive(plug.quotes);
  useOtherLines(plug);
  return soon(plug);
}
/** An exit that nobody could read may stand there all the same. Null: all of them were read. */
export function guardsUnread(plug: Plug): string | null {
  const positions = known(plug.positions.read());
  return (plug.owned && known(plug.money?.gaps?.read())?.some((g) => !g.aside && g.id === 'trading')) ||
    positions?.some((p) => p.guardsRead !== 'known') ||
    known(plug.owned?.read())?.some((c) => c.stopsRead !== 'known')
    ? `Some stop losses and take profits can’t be read right now.`
    : null;
}
/** Every source that can put a row here must have answered before the list can say none. */
export function waitingFor(plug: Plug, timed = false) {
  const of: Live<unknown>[] = [plug.positions, plug.orders];
  if (plug.owned) of.push(plug.owned);
  if (plug.daily?.alerts) of.push(plug.daily.alerts);
  if (plug.waits) of.push(plug.waits);
  of.push(...waitingSchedules(plug));
  if (timed && plug.money?.moves) of.push(plug.money.moves);
  if (plug.owned && plug.money?.gaps) of.push(plug.money.gaps);
  if (plug.fromWallet && known(plug.fromWallet.here.read())) of.push(plug.fromWallet.items);
  const positions = known(plug.positions.read()),
    fired = positions?.find((p) => p.fired ?? p.targetFired),
    goes = fired?.fired ?? fired?.targetFired,
    blind = known(plug.daily?.alerts.read())?.list.find((a) => a.state === 'blind'),
    unread = guardsUnread(plug);
  const none =
    fired && goes
      ? stillGoes({ side: fired.side, fired: goes }, baseOf(plug, fired.market), many)
      : blind
        ? `${baseOf(plug, blind.market)} alert, ${alertStateLabel(blind)}`
        : unread
          ? unread
          : timed
            ? known(plug.money?.moves.read())?.some((m) => m.unread)
              ? 'Reading upcoming activity…'
              : 'No scheduled activity or pending price triggers.'
            : `No stop loss, take profit, order or alert waits for a price.`;
  return { what: 'Upcoming activity', of, none };
}

/** A transfer with no arrival time still waits for an arrival, never a price. */
export const byTime = (x: Soon): boolean =>
  x.page.k === 'move' ||
  x.page.k === 'paid' ||
  x.id === 'funding' ||
  (x.id.startsWith('overtime:') && !x.at) ||
  (x.page.k === 'fromwallet' && !x.at);
/** Everything that will happen without anybody touching it: first what has a time, then the prices, the nearest first. */
export function soon(plug: Plug): Soon[] {
  const out: Soon[] = [],
    by = marketsBy(plug),
    quotes = known(plug.quotes.read()) ?? {},
    read = plug.positions.read(),
    positions = known(read) ?? [],
    coins = plug.owned?.read(),
    dangers = plug.dangers?.read(),
    orders = known(plug.orders.read()) ?? [];
  const face = (m: MarketId): JSX.Element => <Face of={baseOf(plug, m)} share={by.get(m)?.group === 'stock'} />;
  for (const m of someRead(plug.money?.moves.read()))
    // Only an amount coming to this account belongs here. Money and Activity still show the transfer in full.
    if (m.state === 'moving' && !m.unread && m.to.where !== 'somebody' && m.to.where !== 'outside' && m.arrives !== null)
      out.push({
        id: `move:${m.id}`,
        near: -2e12 + (m.expected ?? 0) / 1e3,
        market: null,
        face: <Sign of="in" />,
        name: m.kind === 'deposit' || m.to.where === 'wallet' ? 'Deposit arrives' : 'Transfer arrives',
        page: { k: 'move', id: m.id },
        ...(m.late ? { late: true as const } : m.expected ? { until: m.expected } : {}),
        brings: m.arrives,
        asset: m.asset,
      });
  const paid = positions.filter((p) => p.carry);
  if (paid.length)
    out.push({
      id: 'funding',
      near: -1,
      market: null,
      face: <Sign of="clock" />,
      name: `Funding on ${paid.length === 1 ? '1 trade' : `${paid.length} trades`}`,
      page: { k: 'next' },
      until: Math.min(...paid.map((p) => p.carry!.next)),
      brings: read.is === 'known' ? carried(positions) : null,
    });
  const far = (m: MarketId, p: Dec): number => {
    const q = toPixel(quotes[m]?.mark ?? '0');
    return q ? Math.abs(Number(p) / q - 1) : 9;
  };
  for (const p of positions) {
    const c = coverOf(p);
    for (const [what, e] of [
      ['stop', p.stop],
      ['target', p.target],
    ] as const)
      if (e)
        out.push({
          id: `${what}:${p.market}`,
          near: far(p.market, e.trigger),
          market: p.market,
          face: face(p.market),
          name: `${baseOf(plug, p.market)} ${what === 'stop' ? stopNoun(p.side) : several(p, 'target') ? 'take profits from' : 'take profit'}${what === 'stop' && c.is === 'part' ? `, ${shareCovered(c, p.size)} of it` : ''}`,
          page: { k: 'exit', id: idOf(plug, p.market), market: p.market, what },
          at: e.trigger,
          brings: read.is === 'known' ? tradeAhead(p, what, dangers) : null,
        });
  }
  // The target of a coin is a sale that waits, and stands with the orders.
  for (const x of someRead(coins))
    if (x.stop)
      out.push({
        id: `stop:${x.market}`,
        near: far(x.market, x.stop.trigger),
        market: x.market,
        face: face(x.market),
        name: `${x.asset} you own, ${forAll(x.stop) ? 'stop loss' : 'partial stop loss'}`,
        page: { k: 'exit', id: idOf(plug, x.market), market: x.market, what: 'stop' },
        at: x.stop.trigger,
        brings: coins?.is === 'known' ? coinAhead(x) : null,
      });
  for (const o of orders)
    if (o.role !== 'stop' && o.role !== 'target') {
      const at = o.trigger ?? o.price;
      if (at)
        out.push({
          id: `order:${o.id}`,
          near: far(o.market, at),
          market: o.market,
          face: face(o.market),
          name: `${waitingOrder(o)} ${baseOf(plug, o.market)}`,
          page: { k: 'order', id: o.id },
          at,
          brings: null,
        });
    }
  const { groups, unread: unavailable } = scheduledOrders(plug);
  // Where the other orders weren't read either, the list says that of all of them.
  if (unavailable && known(plug.orders.read()))
    out.push({
      id: 'overtime:unread',
      near: -3e12,
      market: null,
      face: <Sign of="warn" />,
      name: unavailable,
      page: { k: 'next' },
      brings: null,
    });
  // For equal times keep in-app orders first.
  for (const { rows, prefix, at: readAt } of groups.toReversed())
    for (const o of rows) {
      const { besidePrice } = scheduleWords(o, baseOf(plug, o.market));
      const at = o.startsAt?.price;
      out.push({
        id: `overtime:${o.id}`,
        near: at ? far(o.market, at) : -1e12 + (o.ends ?? 0) / 1e3,
        market: o.market,
        face: face(o.market),
        name: `${prefix}${besidePrice}`,
        page: coinOf(plug, o.market),
        ...(at ? { at } : readAt !== null && o.ends ? { until: o.ends } : {}),
        brings: null,
      });
    }
  for (const a of known(plug.daily?.alerts.read())?.list ?? [])
    if (hasPlace(a))
      out.push({
        id: `alert:${a.id}`,
        // One that follows more than a price has no distance, so it stands behind those that do.
        near: a.on ? 8 : far(a.market, a.price),
        market: a.market,
        face: <Sign of="bell" />,
        name: isOpen(a)
          ? `Alert ${alertStateShort(a)}: ${baseOf(plug, a.market)}`
          : `Alert · ${baseOf(plug, a.market)}${a.on ? ` ${a.on.says}` : ''}`,
        page: coinOf(plug, a.market),
        ...(a.on ? {} : { at: a.price }),
        brings: null,
      });
  // An order that waits for the market asks when it happens. One that is ready stands among what needs them.
  for (const w of someRead(plug.waits?.read()))
    if (w.state === 'waiting' && w.draft) {
      const level = w.when.is === 'watch' ? null : w.when.price;
      out.push({
        id: `wait:${w.id}`,
        near: level ? far(w.market, level) : 8,
        market: w.market,
        face: face(orderMarket(w)),
        // In a row there is room for what, and its coin's page says how much.
        name: `Asks for your OK: ${w.act.split(',')[0]}`,
        more: `When ${w.words}`,
        page: coinOf(plug, orderMarket(w)),
        ...(level ? { at: level } : {}),
        brings: null,
      });
    }
  // What the person's own wallet waits with stands among the others: by its price, or by the time of its next one.
  const assets = known(plug.daily?.assets.read());
  for (const x of someRead(plug.fromWallet?.items.read())) {
    // One that can't trade won't come by itself: it stands among what needs them.
    if (!waitsWell(x)) continue;
    const next = x.times?.next ?? null,
      market = assets?.find((a) => a.symbol === x.coin)?.main ?? null,
      waits = x.price && market;
    out.push({
      id: `wallet:${x.id}`,
      near: waits ? far(market, x.price!) : -1e12 + (next ?? x.ends) / 1e3,
      market: waits ? market : null,
      face: <Face of={x.coin} />,
      name: walletName(x, !!waits),
      more: 'From your wallet',
      page: { k: 'fromwallet', id: x.id },
      ...(waits ? { at: x.price! } : next ? { until: next } : {}),
      brings: null,
    });
  }
  const also = known(plug.also?.read());
  // The next time of a payment that repeats.
  for (const x of also?.pays ?? []) {
    const next = x.each?.find((one) => one.at > Date.now())?.at;
    if (next)
      out.push({
        id: `pay:${x.id}`,
        near: -1e12 + next / 1e3,
        market: null,
        face: <Sign of="person" />,
        name: `Pays ${withOf(x)}`,
        page: { k: 'paid', id: x.id },
        until: next,
        brings: neg(x.amount),
      });
  }
  // What an idea holds is no trade of the account, and its exit stands at the exchange like any other.
  for (const { run } of also?.ideas ?? [])
    for (const [i, one] of (run.holds ?? []).entries()) {
      const market = assets?.find((a) => a.symbol === one.coin)?.main ?? null;
      if (one.stop && market)
        out.push({
          id: `idea:${run.id}:${i}`,
          near: far(market, one.stop.at),
          market,
          face: face(market),
          name: `Your ${kindOf(run)}’s ${one.coin} ${stopNoun(one.side)}`,
          page: placePage('ideas'),
          at: one.stop.at,
          brings: neg(one.stop.loss),
        });
    }
  return out.sort((a, b) => a.near - b.near);
}
/** What it brings from now, so with every price: the lists around it draw again only for another line. */
export function Brings({ x, className = '' }: { x: Soon; className?: string }): JSX.Element {
  const plug = usePlug(),
    exit = x.page.k === 'exit' ? x.page : null,
    risks = useLive<readonly Danger[]>(exit?.what === 'stop' ? (plug.dangers ?? (NONE as never)) : (NONE as never)),
    trade = usePart(plug.positions, (all) => {
      if (!exit) return x.id === 'funding' ? carried(all) : null;
      const p = all.find((one) => one.market === exit.market);
      return p ? tradeAhead(p, exit.what, risks) : null;
    }),
    coin = usePart(plug.owned ?? (NONE as never), (all: readonly Owned[]) => {
      const own = exit?.what === 'stop' ? all.find((one) => one.market === exit.market) : undefined;
      return own ? coinAhead(own) : null;
    }),
    v = exit || x.id === 'funding' ? ((trade.is === 'known' ? trade.value : null) ?? (coin.is === 'known' ? coin.value : null)) : x.brings;
  return <span className={`${className} ${v ? tone(v) : ''}`}>{broughtWords(x, v)}</span>;
}
/** What a stop or a target would make stands here in the cents of its own page. */
export const broughtWords = ({ asset, page }: Soon, v: Dec | null): string =>
  v && asset && asset !== 'USDC' ? `${many(v, 32)} ${asset}` : v ? (page.k === 'exit' ? makes(v) : cash(v, true)) : '';
export function SoonRow({ x }: { x: Soon }): JSX.Element {
  return (
    <Row
      id={x.id}
      to={x.page}
      face={x.face}
      name={x.name}
      {...(x.at && x.market ? { a: <WaitsAt market={x.market} at={x.at} /> } : {})}
      b={<Brings x={x} />}
      c={x.late ? 'late' : x.until ? <Left to={x.until} /> : x.market && x.at ? <Away id={x.market} to={x.at} /> : ''}
    />
  );
}

const NONE: Live<null> = still({ is: 'unknown', why: '' });

type AssetShare = {
  id: string;
  name: string;
  value: Dec | null;
  cents: Dec | null;
  tenths: bigint | null;
  /** All parts together, which this is a share of. */ whole: Dec;
  /** Only for drawing. */ v: number;
};
interface Split {
  gaps: readonly Gap[] | null;
  others: readonly Elsewhere[] | null;
  parts: readonly AssetShare[];
}
const partsOf = new WeakMap<readonly Holding[], Split>();
/** In transit still counts here. A missing price must not turn a known part into the whole coin. */
function split(all: readonly Holding[], gaps: readonly Gap[] | null, others: readonly Elsewhere[] | null): readonly AssetShare[] {
  const saved = partsOf.get(all);
  if (saved && saved.gaps === gaps && saved.others === others) return saved.parts;
  const by = new Map<string, { id: string; name: string; value: Dec; cents: Dec }>(),
    missing = new Set<string>(),
    gapsById = new Set(gaps?.map((x) => x.id)),
    put = (asset: string, name: string | null | undefined, value: Dec, cents: Dec) => {
      const row = by.get(asset);
      if (row) {
        row.value = add(row.value, value);
        row.cents = add(row.cents, cents);
      } else by.set(asset, { id: asset, name: asset === 'USDC' ? 'Dollars' : (name ?? asset), value, cents });
    };
  for (const h of countedIn(all)) {
    if (h.value == null) {
      // Unidentified tokens never counted in the total, even when they have a familiar name.
      if (!isZero(h.amount) && !gapsById.has(`price-${h.where}-${h.asset}-unsure`)) missing.add(h.asset);
      continue;
    }
    put(h.asset, h.name, h.value, inCents(h)!);
  }
  // the total has their other wallets in it, and so has what it is made of
  for (const one of others ?? []) for (const { asset, name, value, cents } of one.coins ?? []) put(asset, name, value, cents);
  const rows = [...by.values()].sort((a, b) => cmp(b.value, a.value) || (a.id < b.id ? -1 : 1)),
    shares = missing.size
      ? null
      : apportion(
          rows.map((x) => x.value),
          1000,
        ),
    whole = add('0', ...rows.map((x) => x.value)),
    parts = rows.flatMap(({ id, name, value, cents }, i) =>
      cmp(value, '0') > 0
        ? [
            {
              id,
              name,
              value: missing.has(id) ? null : value,
              cents: missing.has(id) ? null : cents,
              tenths: shares?.[i] ?? null,
              whole,
              v: toPixel(value),
            },
          ]
        : [],
    );
  partsOf.set(all, { gaps, others, parts });
  return parts;
}
export function sharesOf(plug: Plug): readonly AssetShare[] {
  const held = seenOf(plug).holdings.read();
  if (!('value' in held)) return [];
  const places = plug.money?.places?.read(),
    gaps = missingOf(plug)?.read(),
    others = plug.money?.elsewhere?.read(),
    parts = split(held.value, known(gaps), known(others));
  // During a refresh retain a complete remembered split only when it accounts for the remembered total.
  if (held.is === 'old') {
    const total = known(seenOf(plug).account.read())?.everything;
    if (total && parts.every((p) => p.tenths !== null) && cmp(add(...parts.map((p) => p.value!)), total) === 0) return parts;
  }
  return held.is === 'known' &&
    (!places || (places.is === 'known' && placesRead(places.value))) &&
    (!gaps || (gaps.is === 'known' && pricesRead(gaps.value))) &&
    (!others || (others.is === 'known' && others.value.every((one) => one.copy || (one.coins && !one.onItsWay))))
    ? parts
    : parts.map((x) => ({ ...x, tenths: null }));
}
/** Redraw bars and labels only at the precision they show. */
export function useShares(): readonly AssetShare[] {
  const plug = usePlug();
  usePart(plug.money?.places ?? (NONE as never), placesRead);
  usePart(missingOf(plug) ?? (NONE as never), (gaps: readonly Gap[]) => JSON.stringify(gaps.map((g) => [g.id, g.aside])));
  usePart(plug.money?.elsewhere ?? (NONE as never), () => JSON.stringify(sharesOf(plug).map((p) => [p.id, p.cents, p.tenths?.toString()])));
  usePart(seenOf(plug).account, (a) => (seenOf(plug).holdings.read().is === 'old' ? (a.everything ?? null) : null));
  usePart(seenOf(plug).holdings, () => JSON.stringify(sharesOf(plug).map((p) => [p.id, p.name, p.tenths?.toString()])));
  return sharesOf(plug);
}
/** “More” is the sum of the very same tenths as on the expanded list. */
export function shareText(...parts: readonly AssetShare[]): string {
  let n = 0n,
    sum: Dec = '0';
  for (const part of parts) {
    if (part.tenths === null || part.value === null) return '–';
    n += part.tenths;
    sum = add(sum, part.value);
  }
  return tenthsText(n, sum, parts[0]?.whole ?? '0');
}
/** `still`: in a form or a review it always says how things are now, wherever the line stands. */
export function MadeOf({ mine, still }: { mine?: string; still?: true }): JSX.Element {
  const all = useShares(),
    most = all[0]?.v ?? 1;
  return (
    <>
      <Part name={still ? 'Allocation' : <Word now="Allocation" then="Past allocation" would="Projected allocation" />} c="share" />
      {all.map((x) => (
        <Made1
          key={x.id}
          still={!!still}
          id={x.id}
          name={x.name}
          mine={x.id === mine}
          bar={x.tenths === null ? 0 : (x.v / most) * 100}
          share={shareText(x)}
        />
      ))}
    </>
  );
}
function Made1({
  id,
  name,
  mine,
  still,
  bar,
  share,
}: {
  id: string;
  name: string;
  mine: boolean;
  still: boolean;
  bar: number;
  share: string;
}): JSX.Element {
  const at = useAt((t) => {
      const v = t.of(id),
        m = t.made();
      return !m || !v ? '' : `${((v / m.most) * 100).toFixed(1)}|${((v / m.sum) * 100).toFixed(1)}%`;
    }),
    s = still ? null : at,
    [b, c] = s === null ? [bar, share] : s ? [Number(s.split('|')[0]), s.split('|')[1]] : [0, ''];
  return (
    <div className={`row madeof${mine ? ' mine' : ''}`}>
      <Face of={id} />
      <span className="name">{name}</span>
      <span className="bar">
        <i style={{ width: b ? `${Math.max(1, b)}%` : 0, background: COLORS[id] ?? '#7a8486' }} />
      </span>
      <span className="n c">{c || '–'}</span>
    </div>
  );
}
export const SinceMoved = memo(function SinceMoved({
  id,
  main,
  name,
  share,
  from,
}: {
  id: string;
  main: MarketId;
  name: string;
  share: boolean;
  from: Dec;
}): JSX.Element {
  return (
    <Row
      id={`since:${id}`}
      to={{ k: 'coin', id }}
      face={<Face of={id} share={share} />}
      name={name}
      a={<Price id={main} />}
      b=""
      c={<Since0 id={main} from={from} />}
    />
  );
});
type Moved = {
  what: string;
  words: string;
  market: MarketId | null;
  amount: Dec | null;
  more?: string | null;
  did?: { size: Dec; price?: Dec };
  arrives?: { amount: Dec; asset: string };
};
interface Swap {
  bought: boolean;
  coin: string;
  sized: boolean;
  /** What it was worth at its price, before the fee. */
  usd: Dec;
  price: Dec | null;
  /** What arrived, after the fee. Null: this list doesn't say, so nobody may write that something did. */
  came: string | null;
}
/**
 * A coin bought or sold for dollars: how much of it, at which price, what it was worth and what arrived. The size comes from the line's own words
 * ("0.01 at 47415"), or from what the exchange showed of the order. Null: this is no such exchange, or nobody knows what it was worth.
 */
export function swapOf(plug: Plug, x: Moved): Swap | null {
  if (x.what !== 'trade' || !x.market || marketsBy(plug).get(x.market)?.kind !== 'spot') return null;
  // The exchange says no amount for a coin: size and price say it.
  const told = /^([\d.]+) at ([\d.]+)$/.exec(x.more ?? ''),
    dollars = x.amount ?? (told ? mul(told[1]!, told[2]!, 'half-up') : null);
  if (!dollars) return null;
  const b = baseOf(plug, x.market),
    size = x.did?.size ?? told?.[1];
  return {
    bought: x.amount ? x.amount.startsWith('-') : x.words.endsWith(' bought'),
    coin: size ? `${many(size)} ${b}` : b,
    sized: !!size,
    usd: dollars.replace(/^-/, ''),
    price: x.did?.price ?? told?.[2] ?? null,
    came: x.arrives ? arrived(x.arrives) : null,
  };
}
/**
 * The same in one line, what went and what came after the fee, in no colour, because it is never a win or a loss: "$474.15 → 0.009993 BTC". A network
 * counts a coin in up to 18 digits. They would push its name off the line, so a long amount ends in "…" here, and its page has all of it.
 */
export function swapped(plug: Plug, x: Moved): string | null {
  const s = swapOf(plug, x);
  if (!s?.came || !x.arrives) return null;
  const { amount, asset } = x.arrives;
  return `${s.bought ? cash(s.usd) : s.coin} → ${s.bought ? `${many(amount, 8)} ${asset}` : s.came}`;
}
/** What something brought. An order that only opened has cost its fee and lost nothing: it stays quiet. */
export function Made({
  what,
  words,
  amount,
  coin,
  savings,
}: {
  what: Line['what'];
  words: string;
  amount: Dec | null;
  /** `inCoin`: what moved, where it was no dollars. */ coin?: string | null;
  savings?: true | undefined;
}): JSX.Element {
  return coin ? (
    <span className="old">{coin}</span>
  ) : amount ? (
    <span className={what === 'transfer' || /opened|increased|bought|sold/.test(words) ? 'old' : tone(amount)}>
      {listedLine({ what, ...(savings ? { savings } : {}) }, amount, what !== 'transfer')}
    </span>
  ) : (
    <></>
  );
}
