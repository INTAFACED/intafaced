/**
 * Where the money lies and how it flows. Every place is a card with its own lines in it, and the one that holds the most has the most room. Between them
 * run the routes money can take (money-routes.tsx), and on them whatever is on its way. Press a route, or pull from one place to another, and the form
 * beside it is filled in.
 */
import { useFrozen } from '../../base/frozen.ts';
import { Suspense, memo, useContext, useMemo, useRef, useState, type CSSProperties, type JSX, type ReactNode } from 'react';
import { add, toPixel } from '../../base/dec.ts';
import { usePart } from '../../base/use-live.ts';
import type { Dec, Holding, Known, Plug } from '../../plug.ts';
import type { Place, StuckPart, Way as Road, Where } from '../../plug/money.ts';
import { inCents, madeInCents } from '../../base/total.ts';
import { SPENDING_STAYS, feeCoinWords, isFeeCoin, placesOf } from '../columns/can-pay.ts';
import { BecauseOf } from '../columns/because.tsx';
import { EARNS_HERE, heldAt, isWayIn, notSaid, useByName, useLeaves } from '../columns/leaves.ts';
import {
  Face,
  HouseIs,
  NEVER,
  Sign,
  day,
  marketsBy,
  seenOf,
  useKnown,
  useMarket,
  useOpen,
  usePlug,
  useSize,
  useSomeRead,
} from '../columns/kit.tsx';
import { cash, many, pct, priced, tone } from '../columns/figure.ts';
import { useGap, useWhy } from '../columns/state.tsx';
import { SELLS, SELLS_WHAT, ShopRow, useSells, useShops } from '../columns/sells.ts';
import { baseOf, coinOf, known, placePage } from '../columns/trail.ts';
import { Offers } from './home.tsx';
import { Copy, NAME, SIGN, type Plan } from './money-form.tsx';
import { short } from '../columns/outcome.ts';
import type { End } from './money-lines.ts';
import { Routes } from './money-routes.tsx';
import { Dot, Title, Track } from './parts.tsx';
import { useCountedOn } from '../from-wallet/form.ts';
import { usePay } from '../pay/here.ts';
import { PeopleByName } from '../pay/between.tsx';
import { Pane } from './pool.tsx';
import { useMadeInADay } from './reach.ts';
import { Small } from './small.tsx';

type Pour = (from: Where, to: Where, text: string) => void;
/** What is less than this would stand there as "$0.00", so it gets no line of its own. */
export const CENT = 0.005;
export function Picture({
  plan,
  pour,
  to,
  children,
}: {
  plan: Plan;
  /** Whose address stands in the form. */ to: string | null;
  /** Fills the form in, with an amount too. */ pour: Pour;
  children?: ReactNode;
}): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    box = useRef<HTMLDivElement>(null),
    [pull, drag] = useState<{ from: Where; x: number; y: number; x0: number; y0: number; over: End | null; who: string | null } | null>(
      null,
    ),
    from = useRef<{ w: Where; x: number; y: number } | null>(null);
  const places = useKnown(plug.money?.places) ?? [],
    people = useKnown(plug.money?.people) ?? [],
    ways = useSomeRead(plug.money?.ways),
    [near, point] = useState<string | null>(null),
    of = (w: Where): Place | undefined => places.find((p) => p.where === w),
    spends = useSpending(of('spending')).stands;
  // Whose trading holds only a line or two sees below it what could stand there.
  const coins = usePart(seenOf(plug).holdings, (h) => [...new Set(h.filter((x) => x.asset !== 'USDC').map((x) => x.asset))].join()),
    own = 'value' in coins ? coins.value : '',
    held = of('trading'),
    few = !!held && held.stuck.reduce((n, s) => n + (s.parts?.length ?? 1), 0) < 5;
  const at = (e: React.PointerEvent): { x: number; y: number } => {
    const b = box.current!.getBoundingClientRect(),
      z = b.width / (box.current!.offsetWidth || 1);
    return { x: (e.clientX - b.x) / z, y: (e.clientY - b.y) / z };
  };
  const land = (e: React.PointerEvent): { over: End | null; who: string | null } => {
    const el = document
      .elementsFromPoint(e.clientX, e.clientY)
      .map((x) => x.closest<HTMLElement>('[data-end]'))
      .find(Boolean);
    return { over: (el?.dataset['end'] as End) ?? null, who: el?.dataset['who'] ?? null };
  };
  const can = (a: Where, z: End | null): boolean => !!z && z !== a && z !== 'outside' && ways.some((w) => w.from === a && w.to === z);
  const down = (e: React.PointerEvent): void => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-vessel]');
    if (el && e.button === 0) {
      const p = at(e);
      from.current = { w: el.dataset['vessel'] as Where, ...p };
    }
  };
  const move = (e: React.PointerEvent): void => {
    const f = from.current;
    if (!f) return;
    const p = at(e);
    if (!pull && Math.hypot(p.x - f.x, p.y - f.y) < 9) return;
    if (!pull) box.current!.setPointerCapture(e.pointerId);
    drag({ from: f.w, x0: f.x, y0: f.y, ...p, ...land(e) });
  };
  const up = (): void => {
    from.current = null;
    if (!pull) return;
    const { from: a, over: z, who } = pull;
    drag(null);
    if (!can(a, z)) return;
    if (z === 'somebody') {
      const p = people.find((x) => x.id === who);
      open('', p ? { k: 'send', to: p.address, name: p.name } : known(plug.pay?.here.read()) ? { k: 'pay' } : { k: 'people' });
    } else open('', { k: 'shift', from: a, to: z as Where });
  };
  const road =
      ways.find((w) => w.from === 'outside' && w.to === 'wallet' && w.address) ?? ways.find((w) => w.from === 'outside' && w.address),
    whose = (e: React.SyntheticEvent): void => point((e.target as HTMLElement).closest<HTMLElement>('[data-who]')?.dataset['who'] ?? null);
  const good = pull && can(pull.from, pull.over),
    lit = (w: End): string =>
      pull ? (pull.from === w ? ' taken' : pull.over === w && good ? ' aim' : can(pull.from, w) ? ' may' : ' cannot') : '';
  return (
    <div
      className={`flow${pull ? ' pulling' : ''}${few ? ' few' : ''}`}
      ref={box}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={up}
      onPointerCancel={() => {
        from.current = null;
        drag(null);
      }}
      onPointerOver={whose}
      onFocus={whose}
      onPointerLeave={() => point(null)}
      onClickCapture={(e) => {
        if (pull) e.stopPropagation();
      }}
    >
      {children}
      <div className="f-left">
        <Trading p={of('trading')} plan={plan} lit={lit('trading')} />
        {few ? (
          <div className="f-rest">
            <Pane className="offers" label="Coins you can own">
              <Title>Coins you can own</Title>
              <Offers has={own.split(',')} />
            </Pane>
          </div>
        ) : null}
      </div>
      <div className={`f-right${ways.some((w) => w.from === 'spending' && w.to === 'somebody') ? ' pays' : ''}`}>
        <Outside road={road} lit={lit('outside')} />
        <Wallet p={of('wallet')} plan={plan} lit={lit('wallet')} />
        <People lit={lit('somebody')} who={pull?.who ?? null} />
        <Spending p={of('spending')} plan={plan} lit={lit('spending')} pour={pour} />
        <div className="m-pair">
          <Apart places={places.filter((p) => p.where === 'savings')} />
          <Sells />
        </div>
        <Apart places={places.filter((p) => p.where !== 'savings')} />
      </div>
      <Routes
        plan={plan}
        who={pull?.who ?? near ?? (plan.to === 'somebody' ? (people.find((p) => p.address === to)?.id ?? null) : null)}
        near={!!near}
        pull={pull ? { from: pull.from, to: good ? pull.over : null } : null}
        people={people}
        spends={spends}
      />
      {pull ? (
        <div className={`f-pull${good ? ' good' : ''}`}>
          <svg aria-hidden>
            <path d={`M${pull.x0} ${pull.y0}L${pull.x} ${pull.y}`} />
            <circle cx={pull.x0} cy={pull.y0} r={2.5} />
          </svg>
          <span style={{ transform: `translate(${pull.x}px,${pull.y}px)` }}>
            {good
              ? pull.over === 'somebody'
                ? `Send to ${people.find((x) => x.id === pull.who)?.name ?? 'somebody'}`
                : `Move to ${NAME[pull.over as Where].toLowerCase()}`
              : `From ${NAME[pull.from].toLowerCase()} to…`}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/** A place: its name, what lies there, and what the amount in the form would take from it or bring. */
function Vessel({
  where,
  p,
  plan,
  lit,
  more,
  aside,
  children,
}: {
  where: Where;
  p: Place | undefined;
  plan: Plan;
  lit: string;
  more: ReactNode;
  /** A second figure beside the sum. */ aside?: ReactNode;
  children?: ReactNode;
}): JSX.Element {
  const open = useOpen(),
    places = usePlug().money?.places,
    read = useKnown(places) !== null,
    gap = useGap(places),
    out = plan.from === where ? plan.leaves : null,
    into = plan.to === where ? plan.lands : null;
  return (
    <Pane className={`vessel ${where}${lit}`} edge={20} label={NAME[where]}>
      <div className="v-in" data-vessel={where} data-end={where}>
        <header className="v-head">
          <button type="button" onClick={() => open('', { k: 'place', where })}>
            <Sign of={SIGN[where]} />
            <span>
              <b>{NAME[where]}</b>
              <small>{more}</small>
            </span>
          </button>
          {out || into ? (
            <em className="v-tag">
              {out ? '−' : '+'}
              {out ?? into}
            </em>
          ) : (
            aside
          )}
          <strong>{!p ? (read ? '' : gap) : p.read === 'unknown' ? 'Not read' : cash(p.value)}</strong>
        </header>
        {children}
      </div>
    </Pane>
  );
}

const summed = (all: readonly (Dec | null | undefined)[]): Dec | null =>
  all.length && all.every((x) => x) ? (all as Dec[]).reduce((a, b) => add(a, b)) : null;
const lying = (h: readonly Holding[], where: Where, asset?: string): readonly Holding[] =>
  h.filter((x) => x.where === where && !x.onItsWay && (asset ? x.asset === asset : true));
/** One coin in one place, as its line says it: everything from one answer, and only its price is still written by its market. */
interface Lies {
  readonly asset: string;
  readonly size: number;
  readonly name: string;
  readonly has: Dec | null;
  readonly price: Dec | null;
  readonly made: Dec | null;
  readonly worth: Dec | null;
  readonly moved: Dec | null;
}
/**
 * What lies in a place, the most first, each with its size against the largest there, in thousandths. As soon as the places say what is there now, the lines
 * under a heading are of now too: the last visit's list stands longer, as long as trading is silent, and with it a wallet said $735.07 over "Dollars $1,000".
 * The card draws them together with its heading, so that no line can stay behind. What changes none of its words draws nothing.
 */
function useLying(plug: Plug, where: Where): readonly Lies[] {
  const read = 'value' in usePart(plug.money?.places ?? NEVER, () => true);
  const k = usePart(read ? plug.holdings : seenOf(plug).holdings, (h) => {
    const by = new Map<string, Holding[]>();
    for (const x of lying(h, where)) by.set(x.asset, [...(by.get(x.asset) ?? []), x]);
    const all = [...by]
        .map(([asset, of]) => ({ asset, of, size: of.reduce((n, x) => n + toPixel(x.value ?? '0'), 0) }))
        .sort((a, b) => b.size - a.size),
      most = all[0]?.size || 1;
    return JSON.stringify(
      all.map(({ asset, of, size }): Lies => {
        const x = of[0]!;
        return {
          asset,
          size: Math.round((size / most) * 1000) / 1000,
          name: x.name ?? asset,
          has: summed(of.map((y) => y.amount)),
          price: x.price,
          made: summed(of.map((y) => y.day)),
          worth: summed(of.map(inCents)),
          moved: x.change24h,
        };
      }),
    );
  });
  const text = 'value' in k ? k.value : '[]';
  return useMemo(() => JSON.parse(text) as Lies[], [text]);
}
/** One coin in one place: how much of it, its price and its day, what it is worth, and under it a line as long as it is large. */
const Coin = memo(function Coin({ where, asset, size, name, has, price, made, worth, moved }: Lies & { where: Where }): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    usd = asset === 'USDC',
    a = usd ? null : known(plug.daily?.asset(asset).read()),
    m = useMarket(a?.own ?? a?.main),
    path = useKnown(usd ? undefined : plug.daily?.paths?.('1D'))?.[a?.id ?? asset],
    movedIs = moved ? tone(moved, 4) : '';
  return (
    <button
      type="button"
      className="item v-coin"
      style={{ '--size': size } as CSSProperties}
      onClick={() => open('', usd ? { k: 'shift', from: where, to: where === 'wallet' ? 'trading' : 'wallet' } : { k: 'coin', id: asset })}
    >
      <Face of={asset} />
      <span className="name">{usd ? 'Dollars' : name}</span>
      <span className="n many" data-own>
        {usd ? '' : has ? many(has, 5) : '–'}
      </span>
      <span className="n each">{usd || !price ? '' : priced(m, price)}</span>
      {usd ? <i className="way" /> : <Small path={path} m={m} tone={movedIs as 'up'} />}
      <span className={`n made ${made ? tone(made) : ''}`}>{usd || !made ? '' : cash(made, true)}</span>
      <span className="n">{worth ? cash(worth) : '–'}</span>
      <span className={`n far ${movedIs}`}>{usd || !moved ? '' : pct(moved)}</span>
    </button>
  );
});

const HELD: Partial<Record<Place['stuck'][number]['why'], string>> = {
  positions: 'Margin in use',
  orders: 'Held by orders',
  loan: 'Borrowed',
  lent: 'Lent out',
};
/** Its coins on one side, and on the other what holds its dollars: every trade and every order with what stands behind it. */
function Trading({ p, plan, lit }: { p: Place | undefined; plan: Plan; lit: string }): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    today = useMadeInADay('place', p?.value),
    made = p && today && Number(today) ? today : null,
    may = useLeaves(p),
    frozen = useFrozen(plug),
    all = useLying(plug, 'trading'),
    coins = all.filter((x) => x.asset !== 'USDC'),
    dollars = all.find((x) => x.asset === 'USDC'),
    lies = p?.stuck.find((s) => s.why === 'coins'),
    because = p?.because?.length ? p.because : undefined,
    held = (p?.stuck ?? []).filter((s) => s.why !== 'coins' && Math.abs(toPixel(s.amount)) >= CENT),
    [box, { w }] = useSize<HTMLDivElement>(),
    // where a line would be drawn out long and thin, every coin stands in a field of its own, with its day as large as there is room
    fields = coins.length > 5 && (held.length || because ? w * 0.65 : w) > 1400,
    cols = Math.max(3, Math.ceil(Math.sqrt(coins.length)));
  return (
    <Vessel
      where="trading"
      p={p}
      plan={plan}
      lit={lit}
      more={
        <>
          {p && heldAt(p) ? <span className="v-bit">{heldAt(p)}</span> : null}
          {made ? (
            <span className="v-bit">
              <i className={tone(made)}>{cash(made, true)}</i> in 24h
            </span>
          ) : null}
        </>
      }
      aside={
        may && p?.read !== 'unknown' && (p?.stuck.length || because) ? (
          <button type="button" className="v-may" onClick={() => open('', { k: 'shift', from: 'trading', to: 'wallet' })}>
            <small>{may.label}</small>
            <b>{may.amount === null ? notSaid(p) : cash(may.amount)}</b>
          </button>
        ) : null
      }
    >
      <div className={`v-two${coins.length && (held.length || because) ? '' : ' one'}`} ref={box}>
        {coins.length ? (
          <div
            className={`v-coins list${fields ? ' fields' : ''}`}
            style={{ '--cols': cols, '--rows': Math.ceil(coins.length / cols) } as CSSProperties}
          >
            <p className="v-group" title={lies?.words}>
              <span className="name">
                {coins.length === 1 ? 'One coin' : `${coins.length} coins`}
                <span className="v-why">. Only dollars can be withdrawn</span>
              </span>
              <span className="n">{lies ? cash(lies.amount) : ''}</span>
            </p>
            {coins.map((x) => (
              <Coin key={x.asset} {...x} where="trading" />
            ))}
          </div>
        ) : null}
        {held.length || because ? (
          <div className="v-held list">
            <BecauseOf of={because} />
            {held.map((s) => (
              <Held
                key={s.why + s.words}
                name={HELD[s.why] ?? s.words.replace(/^Held back (by the exchange|for positions and orders)$/, 'Kept back')}
                words={s.words}
                amount={s.amount}
                parts={s.parts}
                wide={w > 1500}
              />
            ))}
          </div>
        ) : null}
        {p && p.read !== 'unknown' && !p.stuck.length && !because ? (
          <div className="v-new">
            {Number(p.value) && dollars ? <Coin {...dollars} where="trading" size={1} /> : null}
            <p className="v-none">
              {frozen
                ? 'Your account is frozen.'
                : Number(p.value)
                  ? may?.label === 'Can move now'
                    ? 'All of it is available to trade or withdraw to your wallet.'
                    : 'All of it is available to trade or withdraw.'
                  : 'Deposits are available to trade at once.'}
            </p>
            <nav className="do" aria-label="Your trading account">
              <button type="button" onClick={() => open('', { k: 'markets', buy: true })}>
                <Sign of="chart" />
                Trade with it
              </button>
              <button
                type="button"
                onClick={() => open('', Number(p.value) ? { k: 'shift', from: 'trading', to: 'wallet' } : { k: 'add' })}
              >
                <Sign of={Number(p.value) ? 'out' : 'in'} />
                {Number(p.value) ? 'Withdraw' : 'Add money'}
              </button>
            </nav>
          </div>
        ) : null}
      </div>
    </Vessel>
  );
}
function Held({
  name,
  words,
  amount,
  parts,
  wide,
}: {
  name: string;
  words: string;
  amount: Dec;
  parts: readonly StuckPart[] | undefined;
  /** Room for the way of the trade from its stop to its target. */ wide: boolean;
}): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    by = marketsBy(plug),
    trades = useSomeRead(plug.positions),
    most = Math.max(1e-9, ...(parts ?? []).map((x) => toPixel(x.amount)));
  return (
    <>
      <p className="v-group" title={words}>
        <span className="name">{name}</span>
        <span className="n">{cash(amount)}</span>
      </p>
      {parts?.map((x) => {
        const t = trades.find((q) => q.market === x.market && x.words.includes(q.side)),
          o = /^(Buy|Sell) (\S+) (\S+)(?: at (\S+))?$/.exec(x.words); // "Buy 0.5 ETH at 1,650" said like the trades above it
        return (
          <button
            key={x.id}
            type="button"
            className="item v-row"
            title={x.words}
            style={{ '--size': toPixel(x.amount) / most } as CSSProperties}
            onClick={() => open('', x.market ? coinOf(plug, x.market) : { k: 'place', where: 'trading' })}
          >
            {x.market ? <Face of={baseOf(plug, x.market)} share={by.get(x.market)?.group === 'stock'} /> : <Sign of="line" />}
            <span className="name">
              {o ? `${o[3]} ${o[1]!.toLowerCase()}` : x.words}
              {o?.[4] ? <small>{o[4]}</small> : null}
            </span>
            {wide && t ? <Track id={t.market} /> : null}
            {t ? <span className={`n so ${tone(madeInCents(t))}`}>{cash(madeInCents(t), true)}</span> : null}
            {o ? (
              <span className="n so dim" data-own>
                {many(o[2]!, 5)}
              </span>
            ) : null}
            <span className="n">{cash(x.amount)}</span>
          </button>
        );
      })}
    </>
  );
}
/** What a person owns by themselves. */
function Wallet({ p, plan, lit }: { p: Place | undefined; plan: Plan; lit: string }): JSX.Element {
  const plug = usePlug(),
    coins = useLying(plug, 'wallet'),
    byName = useByName(p),
    on = useCountedOn();
  useKnown(plug.money?.ways);
  useKnown(plug.money?.feeCoinFrom);
  return (
    <Vessel
      where="wallet"
      p={p}
      plan={plan}
      lit={lit}
      more={p ? `${p.keptBy === 'Only you' ? 'Only you have the key' : p.keptBy}${on ? `, on ${on}` : ''}` : ''}
    >
      <div className="v-coins list">
        {coins.map((x) => (
          <Coin key={x.asset} {...x} where="wallet" />
        ))}
        {coins
          .filter((x) => isFeeCoin(plug, x.asset))
          .map((x) => (
            <p key={x.asset} className="v-group">
              <span className="name">{feeCoinWords(plug, x.asset, `${x.asset} pays your wallet’s network fees`)}</span>
            </p>
          ))}
        {byName ? (
          <>
            <p className="v-group">
              <span className="name">You can pay it by name, free</span>
              <span className="n">{cash(byName.amount)}</span>
            </p>
            <p className="v-group" title={byName.needs}>
              <span className="name">{byName.needs}</span>
            </p>
          </>
        ) : null}
        {(byName?.stuck ?? p?.stuck)
          ?.flatMap((s) => s.parts ?? [])
          .map((x) => (
            <p key={x.id} className="v-group">
              <span className="name warn">{x.words}</span>
              <span className="n">{cash(x.amount)}</span>
            </p>
          ))}
        {!coins.length && p ? (
          <p className="v-none">
            {p.read === 'unknown'
              ? 'Balance unknown right now. Only you hold the key.'
              : 'No balance yet. Deposits arrive here. Only you hold the key.'}
          </p>
        ) : null}
      </div>
    </Vessel>
  );
}
/** Whether Spending has a card, and whether its dollars can't be moved from here. */
function useSpending(p: Place | undefined): { stands: boolean; stays: boolean } {
  const plug = usePlug(),
    places = useKnown(plug.money?.places),
    ways = useKnown(plug.money?.ways),
    gaps = useSomeRead(plug.money?.gaps),
    /** Only once the partner said that nothing leads out of it: while it is silent, nobody knows. */ stays =
      !placesOf(plug).includes('spending') && ways !== null && !gaps.some((g) => g.where === 'spending' && g.amount === null);
  // Their dollars lie in their own wallet: nothing lies here, and nothing leads here. While that is still being read it isn't said that there is one.
  return { stands: !!p || (!stays && !!places && ways !== null), stays };
}
function Spending({ p, plan, lit, pour }: { p: Place | undefined; plan: Plan; lit: string; pour: Pour }): JSX.Element | null {
  const plug = usePlug(),
    ways = useKnown(plug.money?.ways),
    full = (ways ?? []).some((w) => w.from === 'wallet' && w.to === 'spending' && Number(w.most) > 0),
    moves = placesOf(plug).includes('spending'),
    may = useLeaves(p),
    { stands, stays } = useSpending(p);
  if (!stands) return null;
  return (
    <Vessel
      where="spending"
      p={p}
      plan={plan}
      lit={lit}
      more={stays ? <span title={SPENDING_STAYS}>Can’t be moved from here</span> : 'Money you pay with'}
      aside={
        moves && may && p?.stuck.length ? (
          <span className="v-may">
            <small>{may.label}</small>
            <b>{may.amount === null ? notSaid(p) : cash(may.amount)}</b>
          </span>
        ) : null
      }
    >
      {moves ? (
        <div className="v-fill">
          {full
            ? ['100', '500', '1000'].map((x) => (
                <button
                  key={x}
                  type="button"
                  aria-label={`Move $${x} from your wallet to spending`}
                  onClick={() => pour('wallet', 'spending', x)}
                >
                  +{cash(x).split('.')[0]}
                </button>
              ))
            : null}
          {p && Number(p.value) > 0 ? (
            <button type="button" onClick={() => pour('spending', 'wallet', '')}>
              Take back
            </button>
          ) : null}
        </div>
      ) : null}
    </Vessel>
  );
}
const APART = ['savings', 'protected', 'ideas', 'orders'] as const;
/** Savings have a line of their own, also as the way in to them. Each of the others only for who has some. No line leads there and nothing is pulled out of it here: that is asked on its own page, which it opens. */
function Apart({ places }: { places: readonly Place[] }): JSX.Element | null {
  const open = useOpen(),
    { leave } = useContext(HouseIs),
    own = APART.flatMap((where) => places.filter((p) => p.where === where));
  return own.length ? (
    <div className="aparts">
      {own.map((p) => (
        <Pane key={p.where} className={`vessel apart ${p.where}`} edge={20} label={NAME[p.where]}>
          <div className="v-in">
            <header className="v-head">
              <button
                type="button"
                onClick={() => (p.where === 'savings' && leave ? leave({ room: 'more', part: 'savings' }) : open('', placePage(p.where)))}
              >
                <Sign of={SIGN[p.where]} />
                <span>
                  <b>{NAME[p.where]}</b>
                  <small>{isWayIn(p) ? EARNS_HERE : p.on?.length ? `On ${p.on.join(', ')}` : p.keptBy}</small>
                </span>
              </button>
              <strong>{p.read === 'unknown' ? 'Not read' : cash(p.value)}</strong>
            </header>
          </div>
        </Pane>
      ))}
    </div>
  ) : null;
}
function Sells(): JSX.Element | null {
  const sell = useSells(),
    shops = useShops();
  return sell ? (
    <div className="aparts">
      <Pane className="vessel apart sells" edge={20} label={SELLS}>
        <div className="v-in">
          <header className="v-head">
            <button type="button" onClick={sell}>
              <Sign of="in" />
              <span>
                <b>{SELLS}</b>
                <small>{SELLS_WHAT}</small>
              </span>
            </button>
          </header>
        </div>
      </Pane>
      {shops ? (
        <Suspense fallback={null}>
          <ShopRow
            more={shops}
            draw={({ name, sub, go }) => (
              <Pane className="vessel apart sells" edge={20} label={name}>
                <div className="v-in">
                  <header className="v-head">
                    <button type="button" title={sub} onClick={go}>
                      <Sign of="wallet" />
                      <span>
                        <b>{name}</b>
                        <small>{sub}</small>
                      </span>
                    </button>
                  </header>
                </div>
              </Pane>
            )}
          />
        </Suspense>
      ) : null}
    </div>
  ) : null;
}
function Outside({ road, lit }: { road: Road | undefined; lit: string }): JSX.Element {
  const why = useWhy('Your address', usePlug().money?.ways) ?? 'Your address can’t be shown here yet.';
  const open = useOpen();
  return (
    <Pane className={`outside${lit}`} label="From outside">
      <div className="o-in" data-end="outside" onClick={() => open('', { k: 'add' })}>
        <Sign of="in" />
        <span>
          <b>From outside</b>
          {road?.address && road.network ? (
            <small className="both">
              <i>{short(road.address)}</i> <i>on {road.network}</i>
            </small>
          ) : (
            <small>{why}</small>
          )}
        </span>
        {road?.address && road.network ? <Copy text={road.address} words="Copy address" /> : null}
      </div>
    </Pane>
  );
}
/** One press and the form knows who. */
function People({ lit, who }: { lit: string; who: string | null }): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    all = useSomeRead(plug.money?.people),
    pay = usePay();
  if (pay) return <PeopleByName lit={lit} />;
  return (
    <Pane className={`people${lit}`} label="Send money">
      <Title press={() => open('', { k: 'people' })}>Send money</Title>
      <div className="p-in" data-end="somebody">
        {all.slice(0, 5).map((p) => (
          <button
            key={p.id}
            type="button"
            className={`p-one${who === p.id ? ' aim' : ''}`}
            data-end="somebody"
            data-who={p.id}
            aria-label={`Send to ${p.name ?? short(p.address)}`}
            onClick={() => open('', { k: 'send', to: p.address, name: p.name })}
          >
            <Dot name={p.name ?? p.address} />
            <span>
              <b>{p.name ?? short(p.address)}</b>
              <small>
                {p.times === 0 ? 'nothing yet' : p.times === 1 ? 'once' : `${p.times} times`}
                {p.lastSent ? `, ${day(p.lastSent)}` : ''}
              </small>
            </span>
          </button>
        ))}
        <button type="button" className="p-one" onClick={() => open('', { k: 'people' })}>
          <i className="m-dot new">
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="M8 3.500v9M3.500 8h9" />
            </svg>
          </i>
          <span>
            <b>Somebody new</b>
            <small>To any address</small>
          </span>
        </button>
      </div>
    </Pane>
  );
}
