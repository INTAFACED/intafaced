/** Home. The first column answers: what you have, whether you can leave it alone, what happened, what comes next. */
import { coverOf, shareCovered } from '../../base/cover.ts';
import type { Move } from '../../plug/money.ts';
import { leads } from './can.ts';
import { numberWords } from './locale.ts';
import { memo, type JSX } from 'react';
import { whyFirst } from '../../base/who.ts';
import { add, cmp, mul, sub, toPixel } from '../../base/dec.ts';
import { countedIn } from '../../base/total.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import type { Dec, Live, MarketId, Order, Owned, Plug, Position } from '../../plug.ts';
import {
  Away,
  Face,
  Head,
  Left,
  Moved,
  Part,
  Price,
  Row,
  Sign,
  Since as Since0,
  biggest,
  cash,
  long,
  many,
  marketsBy,
  pct,
  seenOf,
  tone,
  useCol,
  useKnown,
  useOpen,
  usePlug,
  when,
  HouseIs,
} from './kit.tsx';
import { At, Back, Word, coinWas, money, tradeMade, tradeShare, useAt, useHead, went } from './times.tsx';
import { baseOf, coinOf, idOf, known, needs, toldLines, type Page } from './trail.ts';
import { brought } from './trade-line.ts';
import { useContext, useSyncExternalStore } from 'react';
import { useKept } from './kept.ts';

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
export const PLACE = { trading: 'Dollars in trading', wallet: 'Dollars in your wallet', spending: 'Dollars to spend' } as const;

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
  JSON.stringify(moves.map((m) => [m.id, m.state, m.needs, m.arrives, m.late, m.expected]));
const carried = (all: readonly Position[]): Dec | null =>
  all.reduce<Dec | null>((n, p) => (p.carry ? add(n ?? '0', p.carry.amount) : n), null);
/** What selling at the stop of a coin makes against its cost, without what it has made until now. */
const coinAhead = (x: Owned): Dec | null =>
  x.stop?.result && x.value && x.cost ? sub(x.stop.result, sub(x.value, mul(x.cost, x.size, 'half-up'))) : null;
/** Everything that will happen without anybody touching it: first what has a time, then the prices, the nearest first. */
export function soon(plug: Plug): Soon[] {
  const out: Soon[] = [],
    by = marketsBy(plug),
    quotes = known(plug.quotes.read()) ?? {},
    positions = known(plug.positions.read()) ?? [],
    orders = known(plug.orders.read()) ?? [];
  const face = (m: MarketId): JSX.Element => <Face of={baseOf(plug, m)} share={by.get(m)?.group === 'stock'} />;
  for (const m of known(plug.money?.moves.read()) ?? [])
    // Only an amount coming to this account belongs here. Money and Activity still show the transfer in full.
    if (m.state === 'moving' && m.to.where !== 'somebody' && m.to.where !== 'outside' && m.arrives !== null)
      out.push({
        id: `move:${m.id}`,
        near: -2e12 + (m.expected ?? 0) / 1e3,
        market: null,
        face: <Sign of="in" />,
        name: m.kind === 'deposit' || m.to.where === 'wallet' ? 'Money arrives' : 'Money lands',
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
      brings: carried(positions),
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
          name: `${baseOf(plug, p.market)} ${what}${what === 'stop' && c.is === 'part' ? `, ${shareCovered(c, p.size)} of it` : ''}`,
          page: { k: 'exit', id: idOf(plug, p.market), market: p.market, what },
          at: e.trigger,
          brings: e.ahead ?? null,
        });
  }
  // The target of a coin is a sale that waits, and stands with the orders.
  for (const x of known(plug.owned?.read()) ?? [])
    if (x.stop)
      out.push({
        id: `stop:${x.market}`,
        near: far(x.market, x.stop.trigger),
        market: x.market,
        face: face(x.market),
        name: `${x.asset} you own, stop`,
        page: { k: 'exit', id: idOf(plug, x.market), market: x.market, what: 'stop' },
        at: x.stop.trigger,
        brings: coinAhead(x),
      });
  for (const o of orders)
    if (o.role !== 'stop' && o.role !== 'target') {
      const at = o.price ?? o.trigger;
      if (at)
        out.push({
          id: `order:${o.id}`,
          near: far(o.market, at),
          market: o.market,
          face: face(o.market),
          name: `${o.side === 'buy' ? 'Buy' : 'Sell'} ${many(left(o))} ${baseOf(plug, o.market)}`,
          page: { k: 'order', id: o.id },
          at,
          brings: null,
        });
    }
  for (const a of known(plug.daily?.alerts.read())?.list ?? [])
    if (a.state === 'watching' && !a.on)
      out.push({
        id: `alert:${a.id}`,
        near: far(a.market, a.price),
        market: a.market,
        face: <Sign of="bell" />,
        name: `Tells you: ${baseOf(plug, a.market)}`,
        page: coinOf(plug, a.market),
        at: a.price,
        brings: null,
      });
  return out.sort((a, b) => a.near - b.near);
}
const left = (o: Order): Dec => (cmp(o.filled, '0') > 0 ? add(o.size, `-${o.filled}`) : o.size);
/** What it brings from now, so with every price: the lists around it draw again only for another line. */
export function Brings({ x, className = '' }: { x: Soon; className?: string }): JSX.Element {
  const plug = usePlug(),
    exit = x.page.k === 'exit' ? x.page : null,
    trade = usePart(plug.positions, (all) =>
      exit ? (all.find((p) => p.market === exit.market)?.[exit.what]?.ahead ?? null) : x.id === 'funding' ? carried(all) : null,
    ),
    coin = usePart(plug.owned ?? (NONE as never), (all: readonly Owned[]) => {
      const own = exit?.what === 'stop' ? all.find((one) => one.market === exit.market) : undefined;
      return own ? coinAhead(own) : null;
    }),
    v = known(trade) ?? known(coin) ?? (exit ? null : x.brings);
  const amount = v && x.asset && x.asset !== 'USDC' ? `${many(v, 32)} ${x.asset}` : v ? cash(v, true) : '';
  return <span className={`${className} ${v ? tone(v) : ''}`}>{amount}</span>;
}
export function SoonRow({ x }: { x: Soon }): JSX.Element {
  return (
    <Row
      id={x.id}
      to={x.page}
      face={x.face}
      name={x.name}
      {...(x.at && x.market ? { a: <Money market={x.market} at={x.at} /> } : {})}
      b={<Brings x={x} />}
      c={x.late ? 'late' : x.until ? <Left to={x.until} /> : x.market && x.at ? <Away id={x.market} to={x.at} /> : ''}
    />
  );
}
const Money = ({ market, at }: { market: MarketId; at: Dec }): JSX.Element => {
  const m = marketsBy(usePlug()).get(market);
  return <>{m ? numberWords(Number(at), { minimumFractionDigits: 0, maximumFractionDigits: 6 }) : at}</>;
};

const NONE: Live<null> = { read: () => ({ is: 'unknown', why: '' }), watch: () => () => {} };
/** What this list draws again for: another line, never another price. */
const useLines = (plug: Plug): void => {
  usePart(plug.orders, (o) => o.map((x) => x.id + x.filled + x.price + x.trigger).join());
  usePart(plug.positions, (p) => p.map((x) => x.market + x.size + (x.stop?.trigger ?? '') + (x.target?.trigger ?? '')).join());
  usePart(plug.owned ?? (NONE as never), (all: readonly Owned[]) => all.map((x) => x.market + (x.stop?.trigger ?? '')).join());
  usePart(plug.dangers, (d) => d.map((x) => x.kind + x.market + (x.fix ? 1 : 0)).join());
  usePart(plug.holds, (x) => x.map((one) => one.market + one.since).join());
  usePart(plug.became ?? (NONE as never), toldLines);
  usePart(plug.holdings, (h) => h.map((x) => x.asset + x.where + x.amount).join());
  usePart(plug.money?.moves ?? (NONE as never), moveLines);
  usePart(plug.events, (e) => e[0]?.id ?? '');
  usePart(plug.daily?.alerts ?? (NONE as never), (a: { list: readonly { id: string; state: string }[] }) =>
    a.list.map((x) => x.id + x.state).join(),
  );
};

/** For the order of the lines only. */
const worthOf = (all: readonly { asset: string; value: Dec | null }[], asset: string): number =>
  all.reduce((n, h) => (h.asset === asset ? n + Number(h.value ?? 0) : n), 0);

export function Home(): JSX.Element {
  const plug = usePlug(),
    { rows } = useCol();
  useLines(plug);
  const need = needs(plug),
    has = known(plug.holdings.read()),
    holdings = has && countedIn(has),
    positions = known(plug.positions.read());
  const coins = useKept([holdings?.map((h) => h.asset + h.where + h.amount).join()], () =>
    [...new Map((holdings ?? []).filter((h) => h.asset !== 'USDC').map((h) => [h.asset, h])).values()].sort(
      (a, b) => worthOf(holdings!, b.asset) - worthOf(holdings!, a.asset),
    ),
  );
  const dollars = (holdings ?? []).filter((h) => h.asset === 'USDC' && !h.onItsWay);
  const trades = useKept([positions?.map((p) => p.market + p.size).join()], () =>
    [...(positions ?? [])].sort((a, b) => Number(b.value) - Number(a.value)),
  );
  const away = useKnown(plug.daily?.away),
    since = away?.since ?? new Date().setHours(0, 0, 0, 0),
    lines = useSince(since),
    was = lines.length > 0,
    next = soon(plug),
    leaving = useKnown(plug.leaving),
    who = known(plug.who.read()),
    todo = known(plug.daily?.todo.read())?.filter((t) => t.state === 'open') ?? [];
  // The column is filled to its last line: what is yours always stands there whole, the two lists of what was and what comes share the rest.
  const fixed = 2 + 1 + Math.max(1, need.length) + 1 + dollars.length + coins.length + (trades.length ? trades.length + 1 : 0);
  const free = Math.max(6, rows - fixed - (was ? 1 : 0) - (next.length ? 1 : 0)),
    aways = Math.min(lines.length, free - Math.min(next.length, Math.max(4, Math.ceil(free * 0.58)))),
    nexts = Math.min(next.length, free - aways);
  // A tall screen has lines left: what the person follows without having any of it.
  const spare = rows - fixed - nexts - aways - (was ? 1 : 0) - (next.length ? 1 : 0),
    follow =
      spare < 3
        ? []
        : [...new Map((known(plug.watchlist.read()) ?? []).map((id) => [idOf(plug, id), id])).entries()]
            .filter(([id]) => !coins.some((h) => h.asset === id) && !trades.some((p) => idOf(plug, p.market) === id))
            .slice(0, spare - 1);
  // Who has no coin yet: the ones that can be bought here, so that the first step is one press away.
  const start =
      holdings && !coins.length && !trades.length
        ? biggest(known(plug.daily?.assets.read()) ?? [], (a) => toPixel(known(plug.daily?.board?.read())?.rows[a.id]?.volume ?? '0'))
            .filter((a) => !follow.some(([id]) => id === a.id))
            .slice(0, 8)
        : [],
    other = start.length
      ? (known(plug.daily?.assets.read()) ?? [])
          .filter((a) => a.group !== 'crypto' && a.group !== 'currency')
          .slice(0, Math.max(0, spare - follow.length - start.length - 4))
      : [];
  return (
    <>
      <Total />
      <div className="body">
        <Shares />
        <Acts visitor={who?.as === 'visitor'} />
        {need.length ? (
          <Part
            name={need.length === 1 ? 'One thing needs you' : `${need.length} things need you`}
            tone="warn"
            b={need.some((n) => n.cost) ? 'could cost' : ''}
          />
        ) : holdings === null || positions === null ? (
          <Part name="Reading your account…" />
        ) : (
          <Part
            name={trades.length ? 'You can leave it alone' : todo.length ? 'Where to begin' : 'Nothing needs you'}
            {...(trades.length || !todo.length ? { tone: 'good' as const } : {})}
          />
        )}
        {need.map((n) => (
          <Row
            key={n.id}
            id={n.id}
            to={n.page}
            face={
              n.market ? (
                <Face of={baseOf(plug, n.market)} share={marketsBy(plug).get(n.market)?.group === 'stock'} />
              ) : (
                <Sign of="between" />
              )
            }
            name={n.words}
            more={n.when}
            b={n.cost ? <Cost id={n.id} /> : ''}
            c=""
          />
        ))}
        {!need.length && holdings !== null && positions !== null ? (
          trades.length || !todo.length ? (
            <Row id="leaving" to={{ k: 'next' }} face={<Sign of="check" />} name={leaving?.words ?? 'Nothing of yours waits.'} />
          ) : (
            todo.map((t) => (
              <Row
                key={t.id}
                id={`todo:${t.id}`}
                to={
                  t.id === 'money'
                    ? { k: 'add' }
                    : t.id === 'trade'
                      ? { k: 'markets', buy: true }
                      : t.id === 'alert'
                        ? { k: 'alert', id: 'BTC', market: 'BTC-PERP' }
                        : { k: 'coin', id: 'BTC' }
                }
                face={<Sign of="go" />}
                name={t.title}
                more={t.words}
              />
            ))
          )
        ) : null}
        {who?.next ? (
          <Row
            id="who"
            press={() => void who.next!.start()}
            face={<Sign of="person" />}
            name={who.next.words}
            {...(whyFirst(who) ? { more: whyFirst(who) } : {})}
          />
        ) : null}
        {was && aways > 0 ? (
          <>
            <Part
              id="away"
              to={away ? { k: 'away' } : { k: 'activity' }}
              name={away ? `Since you left, ${long(Date.now() - since)} ago` : 'Today so far'}
              b="made you"
              c={away ? 'change' : 'at'}
            />
            {lines.slice(0, aways)}
          </>
        ) : null}
        {next.length ? (
          <>
            <Part id="next" to={{ k: 'next' }} name="Comes next" a="at" b="from now" c="away" />
            {next.slice(0, nexts).map((x) => (
              <SoonRow key={x.id} x={x} />
            ))}
          </>
        ) : null}
        <Part
          id="worth"
          to={{ k: 'worth' }}
          name={<Word now="You have" then="You had" would="You would have" />}
          a="amount"
          b={<Word now="worth" then="worth then" would="would be" />}
          c={<Word now="24h" then="since" would="move" />}
        />
        {holdings === null ? <Row id="wait" name="Reading…" /> : null}
        {coins.map((h) => (
          <Have key={h.asset} asset={h.asset} where={null} name={h.name ?? h.asset} />
        ))}
        {dollars.map((h) => (
          <Have key={h.asset + h.where} asset={h.asset} where={h.where} name={PLACE[h.where]} />
        ))}
        {trades.length ? (
          <>
            <Part name="Open trades" a="size" b={<Word now="so far" then="by then" would="would make" />} c="on margin" />
            {trades.map((p) => (
              <Trade key={p.market} id={p.market} />
            ))}
          </>
        ) : null}
        {follow.length ? (
          <>
            <Part name="You follow" b="price" c="24h" />
            {follow.map(([id, m]) => (
              <Row
                key={id}
                id={`follow:${id}`}
                to={{ k: 'coin', id }}
                face={<Face of={baseOf(plug, m)} share={marketsBy(plug).get(m)?.group === 'stock'} />}
                name={marketsBy(plug).get(m)?.name ?? baseOf(plug, m)}
                b={<Price id={m} />}
                c={<Moved id={m} />}
              />
            ))}
          </>
        ) : null}
        {start.length ? (
          <>
            <Part name="Buy your first coin" b="price" c="24h" />
            {start.map((a) => (
              <Row
                key={a.id}
                id={`first:${a.id}`}
                to={{ k: 'swap', id: a.id, way: 'buy' }}
                face={<Face of={a.symbol} />}
                name={a.name ?? a.symbol}
                b={<Price id={a.main} />}
                c={<Moved id={a.main} />}
              />
            ))}
          </>
        ) : null}
        {other.length ? (
          <>
            <Part name="Or trade a share, an index or gold" b="price" c="24h" />
            {other.map((a) => (
              <Row
                key={a.id}
                id={`other:${a.id}`}
                to={{ k: 'coin', id: a.id }}
                face={<Face of={a.symbol} share={a.group === 'stock'} />}
                name={a.name ?? a.symbol}
                b={<Price id={a.main} />}
                c={<Moved id={a.main} />}
              />
            ))}
          </>
        ) : null}
      </div>
    </>
  );
}
const Total = memo(function Total(): JSX.Element {
  const plug = usePlug(),
    visitor = useKnown(plug.who)?.as === 'visitor',
    a = useLive(plug.account),
    all = known(a)?.everything,
    c = useKnown(plug.change('1D', 'everything'));
  const at = useHead(),
    did = c ? [c.trading, c.coins, c.funding, c.fees].reduce((x, y) => add(x, y), '0') : null,
    share = did && c && Number(c.from) ? String((Number(did) / Number(c.from)).toFixed(6)) : null;
  const open = useOpen(),
    col = useCol();
  /** The line is one press away: where Everything stands on the screen it is only taken into the hand, else Everything opens beside. */
  const press = (): void => {
    const hand = (): boolean => {
      const l = [...document.querySelectorAll<HTMLElement>('.stretch')].find((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.left >= 0 && r.right <= innerWidth + 1;
      });
      l?.focus({ preventScroll: true });
      return !!l;
    };
    if (hand()) return;
    open('worth', { k: 'worth' });
    setTimeout(hand, 80);
  };
  if (at)
    return (
      <Head
        press={press}
        on={col.pick === 'worth'}
        name={<span className="moment">{at.word}</span>}
        sub={<Held else={at.past ? 'Everything you had then' : 'What you would have'} />}
        figure={at.figure}
        more={<span className={at.tone}>{at.more}</span>}
      />
    );
  return (
    <Head
      press={press}
      name={
        <>
          Everything you have
          <Sign of="go" />
        </>
      }
      sub={visitor ? 'From us, to try everything with' : 'Coins, dollars and open trades'}
      figure={all ? cash(all) : '…'}
      more={
        did ? (
          <>
            <span className={tone(did)}>{cash(did, true)}</span>
            {share ? <span className={tone(did)}> {pct(share)}</span> : null} in 24h
          </>
        ) : (
          ''
        )
      }
    />
  );
});
/** While the line is held, the way back stands where the eye is. */
function Held({ else: words }: { else: string }): JSX.Element {
  const t = useContext(HouseIs).times!,
    held = useSyncExternalStore(t.line.watch, () => t.line.held);
  return held ? <Back /> : <>{words}</>;
}
/** For drawing only: what everything is made of, the largest first. */
export function sharesOf(plug: Plug): { id: string; v: number; name: string }[] {
  const by = new Map<string, { id: string; v: number; name: string }>();
  for (const h of countedIn(known(seenOf(plug).holdings.read()) ?? []))
    if (h.value) {
      const x = by.get(h.asset);
      if (x) x.v += Number(h.value);
      else by.set(h.asset, { id: h.asset, v: Number(h.value), name: h.asset === 'USDC' ? 'Dollars' : (h.name ?? h.asset) });
    }
  return [...by.values()].filter((x) => x.v > 0).sort((a, b) => b.v - a.v);
}
/** `still`: in a form or a review it always says how things are now, wherever the line stands. */
export function MadeOf({ mine, still }: { mine?: string; still?: true }): JSX.Element {
  const plug = usePlug();
  useLive(plug.holdings);
  const all = sharesOf(plug),
    sum = all.reduce((n, x) => n + x.v, 0) || 1,
    most = all[0]?.v ?? 1;
  return (
    <>
      <Part
        name={
          still ? (
            'What everything is made of'
          ) : (
            <Word now="What everything is made of" then="What it was made of" would="What it would be made of" />
          )
        }
        c="share"
      />
      {all.map((x) => (
        <Made1 key={x.id} still={!!still} id={x.id} name={x.name} mine={x.id === mine} bar={(x.v / most) * 100} share={(x.v / sum) * 100} />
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
  share: number;
}): JSX.Element {
  const at = useAt((t) => {
      const v = t.of(id),
        m = t.made();
      return !v ? '' : `${((v / m.most) * 100).toFixed(1)}|${((v / m.sum) * 100).toFixed(1)}`;
    }),
    s = still ? null : at,
    [b, c] = s === null ? [bar, share.toFixed(1)] : s ? [Number(s.split('|')[0]), s.split('|')[1]] : [0, ''];
  return (
    <div className={`row madeof${mine ? ' mine' : ''}`}>
      <Face of={id} />
      <span className="name">{name}</span>
      <span className="bar">
        <i style={{ width: b ? `${Math.max(1, b)}%` : 0, background: COLORS[id] ?? '#7a8486' }} />
      </span>
      <span className="n c">{c ? `${c}%` : '–'}</span>
    </div>
  );
}
const Shares = memo(function Shares(): JSX.Element {
  const plug = usePlug(),
    open = useOpen();
  usePart(plug.holdings, (h) => h.map((x) => x.asset + x.amount).join());
  const parts = sharesOf(plug);
  return (
    <div className="share">
      {parts.map((x) => (
        <Slice
          key={x.id}
          id={x.id}
          name={x.name}
          v={x.v}
          press={() => open(x.id === 'USDC' ? 'worth' : `have:${x.id}`, x.id === 'USDC' ? { k: 'worth' } : { k: 'coin', id: x.id })}
        />
      ))}
    </div>
  );
});
function Slice({ id, name, v, press }: { id: string; name: string; v: number; press(): void }): JSX.Element | null {
  const at = useAt((t) => String(Math.round(t.of(id) ?? 0))),
    wide = at === null ? v : Number(at);
  if (!wide) return null;
  return (
    <button
      type="button"
      tabIndex={-1}
      title={name}
      style={{ flex: `${wide} 0 0`, '--of': COLORS[id] ?? '#7a8486' } as React.CSSProperties}
      onClick={press}
    />
  );
}
function Acts({ visitor }: { visitor: boolean }): JSX.Element {
  const col = useCol(),
    open = useOpen(),
    h = useContext(HouseIs),
    all: [string, string, Page][] = [
      ['add', 'Add money', { k: 'add' }],
      ['send', 'Send', { k: 'people' }],
      ['out', 'Withdraw', { k: 'shift', from: 'trading', to: 'wallet' }],
      ['buy', 'Buy a coin', { k: 'markets', buy: true }],
    ];
  const plug = usePlug();
  useKnown(plug.money?.ways);
  void visitor;
  return (
    <div className="acts">
      {all
        .filter(([, , page]) => leads(plug, page))
        .map(([id, w, page]) => (
          <button
            key={id}
            type="button"
            className={col.pick === `act:${id}` ? 'on' : ''}
            data-row="to"
            data-id={`act:${id}`}
            {...(page.k === 'shift' ? { 'data-act': '' } : {})}
            aria-current={col.pick === `act:${id}` || undefined}
            onClick={(e) => {
              e.currentTarget.focus({ preventScroll: true });
              open(`act:${id}`, page, page.k === 'shift');
            }}
          >
            {w}
          </button>
        ))}
      <button type="button" data-row="press" onClick={() => h.desk()}>
        Desk
      </button>
    </div>
  );
}
const Cost = ({ id }: { id: string }): JSX.Element => {
  const plug = usePlug();
  useLive(plug.dangers);
  const c = needs(plug).find((n) => n.id === id)?.cost;
  return <span className="down">{c ? cash(`-${c}`) : ''}</span>;
};

/** A coin that lies in two places is one line here; its page says how much lies where. */
const Have = memo(function Have({
  asset,
  where,
  name,
}: {
  asset: string;
  where: 'wallet' | 'trading' | 'spending' | null;
  name: string;
}): JSX.Element {
  const plug = usePlug(),
    k = useLive(plug.holdings),
    all = (known(k) ?? []).filter((x) => x.asset === asset && (!where || x.where === where) && !(asset === 'USDC' && x.onItsWay)),
    h = all[0],
    usd = asset === 'USDC',
    worth = all.length && all.every((x) => x.value) ? all.map((x) => x.value!).reduce((a, b) => add(a, b)) : null;
  return (
    <Row
      id={usd ? `place:${where}` : `have:${asset}`}
      to={usd ? { k: 'place', where: where! } : { k: 'coin', id: asset }}
      face={<Face of={asset} />}
      name={name}
      {...(h && !usd
        ? {
            a: (
              <span data-own>
                <At
                  of={(t) => {
                    const n = t.many(asset);
                    return [n ? many(n.toFixed(8)) : ''];
                  }}
                >
                  {many(all.map((x) => x.amount).reduce((a, b) => add(a, b)))}
                </At>
              </span>
            ),
          }
        : {})}
      b={<At of={(t) => (usd ? money(t.cash(where!)) : coinWas(t, asset))}>{worth ? cash(worth) : '–'}</At>}
      c={
        usd ? (
          ''
        ) : (
          <At of={(t) => went(t, asset)}>{h?.change24h ? <span className={tone(h.change24h, 4)}>{pct(h.change24h)}</span> : ''}</At>
        )
      }
    />
  );
});
const Trade = memo(function Trade({ id }: { id: MarketId }): JSX.Element {
  const plug = usePlug(),
    p: Position | undefined = known(useLive(plug.positions))?.find((x) => x.market === id),
    b = baseOf(plug, id);
  return (
    <Row
      id={`trade:${id}`}
      to={coinOf(plug, id)}
      face={<Face of={b} share={marketsBy(plug).get(id)?.group === 'stock'} />}
      name={b}
      more={
        p ? (
          <>
            <span className={p.side === 'long' ? 'up' : 'down'}>{p.side}</span> {p.leverage}×
          </>
        ) : (
          ''
        )
      }
      a={p ? <span data-own>{many(p.size)}</span> : ''}
      b={<At of={(t) => tradeMade(t, id)}>{p ? <span className={tone(p.profit)}>{cash(p.profit, true)}</span> : '–'}</At>}
      c={<At of={(t) => tradeShare(t, id)}>{p?.share ? <span className={tone(p.share, 3)}>{pct(p.share, 1)}</span> : ''}</At>}
    />
  );
});
/** What happened while nobody looked, one line each. Who was here all day sees the day. */
function useSince(since: number): JSX.Element[] {
  const plug = usePlug(),
    away = known(plug.daily?.away.read()),
    trading = useKnown(plug.since?.(since)),
    sums = useKnown(plug.money?.activity({ from: since, what: 'funding' }))?.sums,
    said = useKnown(plug.money?.activity({ from: since, what: 'trades' }))?.lines;
  const did = (said ?? known(plug.events.read()) ?? []).filter(
      (e) => e.at > since && e.what !== 'funding' && e.state === 'done' && e.market,
    ),
    lines: JSX.Element[] = [];
  if (trading)
    lines.push(
      <Row
        key="acc"
        id="since:acc"
        to={{ k: 'place', where: 'trading' }}
        face={<Sign of="chart" />}
        name="Your trades and orders"
        b={<span className={tone(trading)}>{cash(trading, true)}</span>}
        c=""
      />,
    );
  for (const e of did.slice(0, 3)) {
    const x = swapped(plug, e);
    lines.push(
      <Row
        key={e.id}
        id={`since:${e.id}`}
        to={{ k: 'line', id: e.id }}
        face={<Face of={baseOf(plug, e.market!)} />}
        name={x ?? e.words}
        b={x ? '' : <Made what={e.what} words={e.words} amount={brought(e)} />}
        c={<span className="old">{when(e.at)}</span>}
      />,
    );
  }
  if (sums && sums.lines)
    lines.push(
      <Row
        key="fund"
        id="since:fund"
        to={{ k: 'activity' }}
        face={<Sign of="clock" />}
        name={Number(sums.funding) < 0 ? 'Funding you paid' : 'Funding you received'}
        b={<span className={tone(sums.funding)}>{cash(sums.funding, true)}</span>}
        c=""
      />,
    );
  const own = new Set([
    ...(known(plug.holdings.read()) ?? []).map((h) => h.asset),
    ...(known(plug.positions.read()) ?? []).map((p) => baseOf(plug, p.market)),
  ]);
  for (const m of (away?.moved ?? []).filter((x) => own.has(x.asset.symbol)))
    lines.push(
      <SinceMoved
        key={m.asset.id}
        id={m.asset.id}
        main={m.asset.main}
        name={m.asset.name ?? m.asset.symbol}
        share={m.asset.group === 'stock'}
        from={m.from}
      />,
    );
  return lines;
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
};
/**
 * A coin bought or sold for dollars: how much of it, at which price, and what it was worth. The size comes from the line's own words
 * ("0.01 at 47415"), or from what the exchange showed of the order. Null: this is no such exchange, or nobody knows what it was worth.
 */
export function swapOf(plug: Plug, x: Moved): { bought: boolean; coin: string; sized: boolean; usd: Dec; price: Dec | null } | null {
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
  };
}
/** The same in one line, what went and what came, in no colour, because it is never a win or a loss: "$474.15 → 0.01 BTC". */
export function swapped(plug: Plug, x: Moved): string | null {
  const s = swapOf(plug, x);
  return s && (s.bought ? `${cash(s.usd)} → ${s.coin}` : `${s.coin} → ${cash(s.usd)}`);
}
/** What something brought. An order that only opened has cost its fee and lost nothing: it stays quiet. */
export function Made({
  what,
  words,
  amount,
  coin,
}: {
  what: string;
  words: string;
  amount: Dec | null;
  /** `inCoin`: what moved, where it was no dollars. */ coin?: string | null;
}): JSX.Element {
  return coin ? (
    <span className="old">{coin}</span>
  ) : amount ? (
    <span className={what === 'transfer' || /opened|increased|bought|sold/.test(words) ? 'old' : tone(amount)}>
      {cash(amount, what !== 'transfer')}
    </span>
  ) : (
    <></>
  );
}
