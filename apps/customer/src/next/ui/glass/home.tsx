import { someRead } from '../../base/known.ts';
import { useHomeDollars } from '../columns/home-dollars.ts';
import { usePay } from '../pay/here.ts';
import { BetweenYou } from '../pay/between.tsx';
import { dayIn } from '../../base/day.ts';
import { useTradeNeeds, TradeRisks } from '../first/trade-risks.tsx';
import { FIRST_TRADE, TwoDoors, useDoorsOn } from '../first/doors.tsx';
import { useFirst } from '../first/entry.ts';
import { useScenario, cashThere, exitWord } from '../first/scenario.tsx';
import { FirstHome, useCopiedAt, useReading } from '../first/reading.tsx';
import { openedHere, ownFirst } from '../first/opened-here.ts';
import { Balance, Welcome } from '../first/welcome.tsx';
/** Home: what you have, whether anything needs you, what happened and what comes next. For when you are not trading. */
import { memo, useCallback, useContext, useEffect, useMemo, useState, useRef, type CSSProperties, type JSX, type ReactNode } from 'react';
import { heldOnly } from '../../base/if-moved.ts';
import { opens } from '../../base/opens.ts';
import { leadsAtOnce } from '../../base/press.ts';
import { limitAsked } from '../../base/day-limit.ts';
import { add, isZero, toPixel } from '../../base/dec.ts';
import { calls } from '../../base/calls.ts';
import { coverOf } from '../../base/cover.ts';
import { isOpen, isTold, toldTitle, urgencyOf } from '../../base/one-line.ts';
import type { Line } from '../../plug/lines.ts';
import { pendingNote, pageForLine, roomForLine, useHomeOneLine, putOff, useLineRoom, useRoomCard } from '../columns/one-line.ts';
import { useUnsure } from '../../base/prices.ts';
import { metNoun } from '../../base/stop-words.ts';
import { Holds, useExpected } from '../columns/holds.tsx';
import { asSeen, useLastVisit } from '../columns/last-trades.ts';
import { TINY, countedIn, inCents, liesThere, madeInCents } from '../../base/total.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import type { Dec, Event, Holding, Known, Live, MarketId, Plug, Position } from '../../plug.ts';
import type { Walk } from '../../plug/waits.ts';
import { Beside } from '../columns/beside.tsx';
import { DOORS_TITLE, useDoors, type Door } from '../columns/doors.tsx';
import { Brings, shareText, useShares, soon, swapped, useSoonLines, waitingFor, type Soon } from '../columns/home.tsx';
import {
  costOf,
  Away,
  Face,
  HouseIs,
  Left,
  Moved,
  Price,
  Sign,
  WaitsAt,
  biggest,
  long,
  marketsBy,
  plain,
  seenOf,
  useKnown,
  useSomeRead,
  useMarket,
  useOpen,
  usePlug,
  useSize,
  when,
} from '../columns/kit.tsx';
import { cash, many, pct, priced, tone, whole } from '../columns/figure.ts';
import { AllEnds } from '../columns/all-ends.tsx';
import { ToEntry } from '../columns/to-entry-way.ts';
import {
  aheadOf,
  aloneBut,
  aloneTitle,
  staysWords,
  useAlone,
  useAsked,
  useSafeNote,
  useUnconfirmed,
  type SafeNote,
} from '../columns/alone.ts';
import { leads } from '../columns/can.ts';
import { EndedIdeas } from '../columns/ended-way.ts';
import { useLeft } from '../columns/left.ts';
import { WhatChanged, Why, useLeftOut, useListedThen, useWhy } from '../columns/state.tsx';
import { At, type Times, coinWas, money, tradeMade, tradeShare, useAt, went } from '../columns/times.tsx';
import {
  baseOf,
  coinOf,
  idOf,
  isStanding,
  known,
  needs,
  placePage,
  pressOf,
  received,
  heldLines,
  toldLines,
  type Need,
  type Page,
} from '../columns/trail.ts';
import { Hero } from './hero.tsx';
import { Today, useVisits } from '../columns/today.tsx';
import { Fits, Title, Track } from './parts.tsx';
import { Pane } from './pool.tsx';
import { Below } from './below.tsx';
import { AGAIN, useAgainSince } from '../columns/again.ts';
import { notYet } from './reach.ts';
import { hasTrades, told, useSince } from './since.ts';
import { Small, SmallOf } from './small.tsx';
import { brief, type RoomProps } from './stage-keys.ts';
import { Guard } from '../columns/guard.tsx';
import { byItsStop } from '../columns/trade-line.ts';
import { later, Waits } from '../columns/later.tsx';
import { Tiles } from './tiles.tsx';
import { shadeOf, useLook } from './tone.ts';
import type { TradeThen } from './would.ts';
import { useFreshLeverage, useWould } from './would-is.ts';
import { useKept, useOnLayout } from '../columns/kept.ts';

const PLACE = {
  trading: 'Dollars in trading',
  wallet: 'Dollars in your wallet',
  spending: 'In Spending',
  protected: 'Protected money',
  ideas: 'Ideas and copies',
  orders: 'Dollars for orders from your wallet',
  savings: 'Your savings',
} as const;
const NONE: Live<never> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
/** What lies where. The dollars in trading change with every price, so of dollars only the place counts: their row says how many. */
export const lines = (h: readonly Holding[]): string =>
  h.map((x) => x.asset + x.where + (x.asset === 'USDC' ? !!x.onItsWay : x.amount)).join();
/** What the page draws again for: another line, never another price. */
export function useLines(plug: Plug): void {
  useSoonLines(plug);
  usePart(plug.dangers, (d) => d.map((x) => x.kind + x.market + (x.fix ? 1 : 0)).join());
  usePart(plug.holds, heldLines);
  usePart(plug.became ?? (NONE as never), toldLines);
  usePart(seenOf(plug).holdings, lines);
  usePart(plug.events, (e) => e[0]?.id ?? '');
}
const share = (plug: Plug, m: MarketId): boolean => marketsBy(plug).get(m)?.group === 'stock';
export const Item = ({
  to,
  press,
  chosen,
  className = '',
  children,
  title,
}: {
  to?: Page | undefined;
  press?: () => void;
  /** Of rows that choose instead of leading somewhere: whether this is the one. */ chosen?: boolean;
  className?: string;
  children: ReactNode;
  title?: string;
}): JSX.Element => {
  const open = useOpen();
  // What leads nowhere is no button.
  if (!to && !press)
    return (
      <div className={`item ${className}`} title={title}>
        {children}
      </div>
    );
  return (
    <button
      type="button"
      className={`item ${className}`}
      title={title}
      aria-pressed={chosen}
      data-goes={opens(to)}
      {...(to ? leadsAtOnce(() => open('', to)) : { onClick: press })}
    >
      {children}
    </button>
  );
};

export const GlassHome = memo(function GlassHome({ under, dock }: { under: boolean; dock: RoomProps | null }): JSX.Element {
  const first = useFirst();
  const [lead, pin] = useState<string>();
  return (
    <FirstHome first={first} onChoose={dock?.shut}>
      <main>
        <GlassBody first={first} under={under} onLead={dock ? pin : undefined} />
      </main>
      {dock ? (
        <Guard>
          <HomeDock way={dock} lead={lead} />
        </Guard>
      ) : null}
    </FirstHome>
  );
});

type DockProps = { way: RoomProps; lead: string | undefined };
const HomeDetail = later<DockProps>(() => import('./home-detail.tsx').then((m) => m.HomeDetail));

function HomeDock(props: DockProps): JSX.Element {
  const part = HomeDetail.useWay(true),
    Detail = part.is;
  return Detail ? (
    <Detail {...props} />
  ) : (
    <Pane className="dock-opening" edge={20}>
      <Waits way={part} />
    </Pane>
  );
}

function GlassBody({
  first,
  under,
  onLead,
}: {
  first: ReturnType<typeof useFirst>;
  under: boolean;
  onLead: ((market: string) => void) | undefined;
}): JSX.Element {
  const reading = useReading(),
    copiedAt = useCopiedAt();
  const plug = usePlug(),
    open = useOpen();
  const isNew = useDoorsOn(first);

  useLines(plug);
  useLeft(plug);
  // The extra market column must already have its place when the first chart is painted.
  const [box, size] = useSize<HTMLDivElement>('before paint', 'home');
  const [own, { h: room }] = useSize<HTMLDivElement>('observed', 'own');
  const [asideLine, { h: asideHigh }] = useSize<HTMLDivElement>();
  const scenario = useScenario();
  const pay = usePay();
  const holdingsTitle = reading?.borrowed ? 'Account holdings' : 'What you own';
  const lastVisit = useLastVisit(),
    /** Also where nothing was open at the last visit: what stands under the trades is then known just as well (#19886). */
    before = reading ? null : lastVisit,
    last = before?.all.length ? before : null,
    expected = useExpected() || last !== null,
    unsure = useUnsure(plug);
  const has = known(seenOf(plug).holdings.read()),
    holdings = has && countedIn(has),
    positions = known(plug.positions.read()),
    { need, repairs, calm, unsure: calmBefore } = useTradeNeeds(reading?.snapshot ? [] : needs(plug), positions),
    standing = need.filter(isStanding),
    visits = useVisits(under) && !reading,
    rawOneLine = useHomeOneLine(plug),
    oneLineMode = Boolean(plug.lines?.on) && !reading?.snapshot && !visits && !scenario,
    [laterId, setLaterId] = useState<string | null>(null),
    // What a stop sold or a limit held back asks for nothing, so it never stands in the place of what does.
    oneLine = oneLineMode && rawOneLine && laterId !== rawOneLine.id && !(isTold(rawOneLine) && need.length > 0) ? rawOneLine : null,
    { room: lineRoom, quiet: unsaid } = useLineRoom(plug, oneLine, { on: oneLineMode && laterId === null, card: true }),
    /** A trade without its whole protection of which nothing was said last time: then no card stands here, and none is drawn while it is read again. */
    bare = unsaid && !!last?.all.some((p) => coverOf(p).is !== 'whole'),
    next = reading?.snapshot ? [] : soon(before ? asSeen(plug) : plug);
  // The next trade in the same coin has the same `id`: what was put off here is forgotten as soon as that sentence has left.
  useEffect(() => {
    if (laterId !== null && rawOneLine?.id !== laterId) setLaterId(null);
  }, [rawOneLine, laterId]);
  const worth = (asset: string): number => (holdings ?? []).reduce((n, h) => (h.asset === asset ? n + Number(h.value ?? 0) : n), 0);
  const coins = useKept([holdings && lines(holdings)], () =>
    [...new Map((holdings ?? []).filter((h) => h.asset !== 'USDC').map((h) => [h.asset, h])).values()].sort(
      (a, b) => worth(b.asset) - worth(a.asset),
    ),
  );
  const dollars = useHomeDollars(plug, holdings, !reading && !scenario),
    /** What stands there is from the last visit, and the newest is on its way. */
    again = !!holdings?.length && [plug.holdings, plug.account].some((one) => one.read().is === 'loading'),
    trades = ownFirst(
      [...(positions ?? [])].sort((a, b) => Number(b.value) - Number(a.value)),
      copiedAt,
    );
  // Somebody who has just signed in stands in this same Home: what a visitor saw stays where it is until their own is read.
  const comesIn = useRef(false);
  comesIn.current = visits || (comesIn.current && (holdings === null || positions === null));
  const waits = comesIn.current;
  const ways = useLive(plug.money?.ways ?? (NONE as never)),
    out = useLeftOut(),
    listedThen = useListedThen(),
    tall = size.h > 1200,
    vast = size.w > 2900,
    few = waits || (holdings !== null && coins.length < 5),
    // What moves most fills what "Upcoming" leaves free: under more than four lines only where three more fit whole, also when the cards above are at their highest.
    rows = next.length,
    above = 166 + 11 + 52 + 30 * (innerHeight > 1300 ? 10 : 5) + 11,
    quiet =
      waits ||
      ((positions !== null || before !== null) && (rows < 5 || (innerWidth > 1020 && size.h >= above + 52 + 30 * rows + 11 + 52 + 3 * 30)));
  // Keep every holding at its full height. Only use the remainder if the volume list
  // has room for its title and at least three rows, and isn't already on the right.
  const listFrame = 42 + 10;
  const ownHeight = listFrame + (coins.length + dollars.length) * (innerHeight >= 1300 ? 46 : 37);
  const volumeBelow = vast && tall && !quiet && !few && !reading && !!holdings?.length && room >= ownHeight + 11 + listFrame + 3 * 30;
  const opens = useCallback((p: Page) => open('', p), [open]),
    doors = useDoors(plug, opens),
    more = visits || reading ? NO_DOORS : doors,
    // Its card stands under what they own only where every holding and every one of its rows is whole. Else the names stand in one line.
    doorsHigh = listFrame + more.length * 30 + 11,
    beside = Math.max(BESIDE, asideHigh),
    roomy = !more.length || room >= ownHeight + beside + doorsHigh,
    // What they could buy gives way first: it fills what is left.
    offers =
      !more.length || !roomy || room >= listFrame + (coins.length + dollars.length) * 30 + beside + doorsHigh + 11 + listFrame + 3 * 34;
  return (
    <div
      className={`home${reading ? ' ft-reading' : ''}${reading?.snapshot ? ' ft-look' : ''}${vast ? ' vast' : ''}${trades.length || expected ? '' : ' no-trades'}`}
      ref={box}
      data-ahead="home"
      data-projecting={!!scenario || undefined}
      data-short-aside={(reading?.snapshot && few) || undefined}
    >
      {visits && !scenario ? (
        first.copy && first.imports ? (
          <Pane className="hero ft-entry" label="Your Hyperliquid account" edge={20}>
            <Welcome first={first} beside={<Today />} />
          </Pane>
        ) : (
          <Pane className="hero" label="Where to begin" edge={20}>
            <TwoDoors first={first} go={(to) => open('', to)} />
          </Pane>
        )
      ) : reading ? (
        <Pane className="hero" label="Account value" edge={20}>
          <reading.parts.ReadLine />
          <Vial hideDollars />
        </Pane>
      ) : first.visible && !scenario ? (
        <Pane className="hero ft-entry" label="Your trades" edge={20}>
          <Welcome first={first} />
        </Pane>
      ) : (
        <Pane className="hero" label="Everything you have" edge={20}>
          <Hero instead={isNew ? <TwoDoors first={first} go={(to) => open('', to)} /> : undefined}>
            {/* Which of them lead anywhere is known a moment later. Until then none is shown, so that none takes another one's place under a finger. */}
            <nav className={`do${plug.money && ways.is === 'loading' ? ' waits' : ''}`} aria-label="Your money">
              {(
                [
                  ['Add', 'in', { k: 'add' }],
                  pay ? ['Pay', 'person', { k: 'pay' }] : ['Send', 'person', { k: 'people' }],
                  ['Withdraw', 'out', { k: 'shift', from: 'trading', to: 'wallet' }],
                  ['Buy', 'wallet', { k: 'markets', buy: true }],
                ] as [string, string, Page][]
              )
                .filter(([, , p]) => leads(plug, p))
                .map(([w, s, p]) => (
                  <button key={w} type="button" {...leadsAtOnce(() => open('', p))}>
                    <Sign of={s} />
                    {w}
                  </button>
                ))}
            </nav>
          </Hero>
          {isNew && !scenario ? null : <Vial />}
        </Pane>
      )}
      <div className="aside">
        {visits ? null : (
          <>
            {reading ? null : <BetweenYou mine most={3} />}
            {oneLineMode ? (
              <>
                {/* Nothing stands before an unanswered order or a transfer waiting on a code/signature, and nothing has to be put off first. */}
                {standing.length && oneLine ? <Needs all={standing} /> : null}
                {oneLine ? (
                  <OneLineNeed
                    line={oneLine}
                    onLater={(line) => {
                      setLaterId(line.id);
                      putOff(line);
                    }}
                  />
                ) : need.length || (!first.visible && !isNew && (calm || calmBefore) && !bare) ? (
                  <Needs all={need} place />
                ) : lineRoom ? (
                  <LineRoom trades={trades.length > 0} calm={calm} />
                ) : null}
                {first.visible && !trades.length && !need.length && !oneLine ? (
                  <Pane label="Your money">
                    <Balance />
                  </Pane>
                ) : null}
                {reading ? null : <EndedIdeas Pane={Pane} Title={Title} />}
                <Received />
                <While />
                {reading ? (
                  <Pane className="ft-ways" label="This account">
                    <reading.parts.CostliestTenMinutes />
                    <reading.parts.Tonight />
                  </Pane>
                ) : null}
              </>
            ) : (
              <>
                {reading ? (
                  <Pane className="ft-focus" label="Account status">
                    <reading.parts.Finding />
                  </Pane>
                ) : first.visible && !trades.length && !need.length ? (
                  <Pane label="Your money">
                    <Balance />
                  </Pane>
                ) : null}
                {trades.length || expected ? (
                  <Pane className="needs trade-risks" label={repairs.size ? 'Needs you' : 'Risk by trade'}>
                    <TradeRisks repairs={repairs} onLead={onLead} />
                    <Holds name="risks" waits={unsure} />
                  </Pane>
                ) : null}
                {!reading?.snapshot ? (
                  <>
                    {need.length || (!first.visible && !isNew && (calm || calmBefore)) ? <Needs all={need} /> : null}
                    {reading ? null : <EndedIdeas Pane={Pane} Title={Title} />}
                    <Received />
                    <While />
                  </>
                ) : null}
              </>
            )}
            {!reading?.snapshot ? <Coming all={next} short={quiet} from={before?.from} /> : null}
          </>
        )}
        {quiet && !(vast && few && reading) ? <Movers busy={vast} /> : null}
      </div>
      {vast ? <Movers /> : null}
      <div className="mid">
        {expected && !visits ? (
          <Pane className="trades" label="Open positions">
            <Title more={last ? <span className="dim">{last.from}</span> : null}>Open positions</Title>
            {last ? (
              <div className="list" style={{ '--said': Math.max(...last.all.map(lengthOf)) } as CSSProperties}>
                {last.all.map((p) => (
                  <LastTrade key={p.market} p={p} />
                ))}
              </div>
            ) : (
              <p className="words">Loading positions…</p>
            )}
            <Holds name="trades" waits />
          </Pane>
        ) : null}
        {trades.length ? (
          <Pane className="trades" label="Open positions">
            <Title
              more={
                <>
                  <span className="dim">before fees</span> <Sum />
                </>
              }
            >
              Open positions
            </Title>
            <div className="list" style={{ '--said': Math.max(...trades.map(lengthOf)) } as CSSProperties}>
              {trades.map((p) => (
                <Trade key={p.market} id={p.market} />
              ))}
              {!reading ? <Coming1 /> : null}
            </div>
            <Below rows={trades.map((p) => p.market)} />
            {!reading && !scenario ? <ToEntry review={(draft) => open('', { k: 'sure', draft })} /> : null}
            {!reading && !scenario ? (
              <AllEnds close={(draft) => open('', { k: 'sure', draft })} leave={() => open('', { k: 'leave' })} />
            ) : null}
            <Holds name="trades" waits={false} />
          </Pane>
        ) : null}
        <Tiles
          many={!trades.length && !expected ? 9 : tall ? (vast ? 15 : 12) : 8}
          begins={
            waits ||
            (!reading && !first.previewing && !first.visible && positions !== null && holdings !== null && !coins.length && !trades.length)
          }
          mine={new Set([...coins.map((h) => h.asset), ...trades.map((p) => idOf(plug, p.market))])}
        />
      </div>
      <div className="own" ref={own} data-ahead="own">
        {visits ? null : (
          <Pane
            className={`coins${few ? ' few' : ''}${coins.some((h) => (h.name ?? '').length > 12) ? ' long' : ''}`}
            label={holdingsTitle}
            style={{ minHeight: volumeBelow || (few && reading) ? ownHeight : undefined }}
          >
            <Title
              more={
                <span className="dim">
                  {/* in the title and not as a line of its own: what stands under this card would move when it goes */}
                  {again
                    ? reading?.borrowed
                      ? 'Reading holdings…'
                      : 'Reading what you own now…'
                    : (listedThen ??
                      (coins.length === 1 ? 'one coin and dollars' : coins.length ? `${coins.length} coins and dollars` : ''))}
                </span>
              }
              press={reading?.snapshot ? undefined : () => open('', { k: 'worth' })}
              opens="worth"
            >
              {holdingsTitle}
            </Title>
            <div className="list">
              {coins.map((h) => (
                <Have key={h.asset} asset={h.asset} name={h.name ?? h.asset} />
              ))}
              {dollars.map((h) =>
                'name' in h ? (
                  <Item key={h.name} to={placePage(h.where)} className="have">
                    <Face of="USDC" />
                    <span className="name">{h.name}</span>
                    <span className="n">{cash(h.value)}</span>
                    <span className="n far" />
                  </Item>
                ) : (
                  <Cash key={h.where} where={h.where} />
                ),
              )}
              {coins.length || dollars.length ? null : (
                <Why what={holdingsTitle} of={[plug.holdings]} none={out ?? (reading?.borrowed ? 'No holdings.' : 'No holdings yet.')} />
              )}
              {/* From when it is stands in the title. A line of its own would push what stands under this card, and once more when the answer is back. */}
              {(coins.length || dollars.length) && !again && !listedThen ? (
                known(plug.holdings.read()) ? (
                  <Why what={reading?.borrowed ? 'Trading account' : 'Your trading account'} of={[plug.account]} />
                ) : (
                  <Why what={holdingsTitle + ' now'} of={[plug.holdings]} />
                )
              ) : null}
            </div>
            {reading?.snapshot ? null : (
              <div className="beside-room" ref={asideLine}>
                <Beside press={() => open('', { k: 'money' })} />
              </div>
            )}
            {more.length && !roomy ? <SmallDoors all={more} /> : null}
          </Pane>
        )}
        {more.length && roomy ? <Doors all={more} /> : null}
        {few ? reading ? <Movers busy /> : offers ? <Offer has={coins.map((h) => h.asset)} /> : null : null}
        {volumeBelow ? <Movers busy /> : null}
      </div>
    </div>
  );
}

/** Allocation, as shades of the liquid in one glass tube. */
const Vial = memo(function Vial({ hideDollars = false }: { hideDollars?: boolean }): JSX.Element | null {
  const plug = usePlug(),
    open = useOpen();
  useLook();
  const parts = useShares(),
    isRead = known(usePart(seenOf(plug).account, () => true)) === true,
    all = isRead && parts.every((x) => x.tenths !== null) ? parts : [],
    width = (x: (typeof all)[number]) => Number(x.tenths),
    big = all.filter((x) => width(x) > 28),
    rest = all.filter((x) => width(x) <= 28),
    away = useAt((t) => shareAt(t, ...rest.map((x) => x.id)));
  if (!all.length || (hideDollars && all.some((x) => x.id === 'USDC' && x.tenths === 1000n))) return null;
  return (
    <div className="vial">
      <div className="tube">
        {all.map((x) => (
          <Part key={x.id} id={x.id} v={width(x)} of={shadeOf(x.id, all)} />
        ))}
      </div>
      <div className="keys">
        {big.map((x) => (
          <button
            key={x.id}
            type="button"
            data-goes={x.id === 'USDC' ? 'worth' : `coin ${x.id}`}
            {...leadsAtOnce(() => open('', x.id === 'USDC' ? { k: 'worth' } : { k: 'coin', id: x.id }))}
          >
            <i style={{ background: shadeOf(x.id, all) }} />
            {x.name}
            <b>
              <Share id={x.id} now={shareText(x)} />
            </b>
          </button>
        ))}
        {rest.length > 1 ? (
          <span>
            <i className="more" />
            {rest.length} more<b>{away ?? shareText(...rest)}</b>
          </span>
        ) : null}
      </div>
    </div>
  );
});
function Part({ id, v, of }: { id: string; v: number; of: string }): JSX.Element {
  const at = useAt((t) => String(Math.round(t.of(id) ?? 0)));
  return <i style={{ flexGrow: Math.max(0.0001, at === null ? v : Number(at)), '--of': of } as CSSProperties} />;
}
function Share({ id, now }: { id: string; now: string }): JSX.Element {
  const at = useAt((t) => shareAt(t, id));
  return <>{at ?? now}</>;
}
/** How much of everything these were at another moment, together. */
function shareAt(t: Pick<Times, 'of' | 'made'>, ...ids: readonly string[]): string {
  const m = t.made();
  let sum = 0;
  for (const id of ids) {
    const v = t.of(id);
    if (v === null) return '–';
    sum += v;
  }
  return !m ? '–' : sum > 0 && sum / m.sum < 0.001 ? TINY : `${((sum / m.sum) * 100).toFixed(1)}%`;
}

const NeedLine = ({ n }: { n: Need }): JSX.Element => {
  const plug = usePlug();
  return (
    <Item {...(n.press ? { press: n.press } : { to: pressOf(plug, n) })} className="need">
      {n.market ? <Face of={baseOf(plug, n.market)} share={share(plug, n.market)} /> : <Sign of="between" />}
      <span className="name">
        <b>{n.words}</b>
        <small>
          <Cost need={n} />
        </small>
      </span>
      <em>{n.act}</em>
    </Item>
  );
};
/** Late answers that ask for nothing: quiet, and apart from what does. */
function Received(): JSX.Element | null {
  const all = received(usePlug());
  return all.length ? (
    <Pane className="needs calm" label="Orders received">
      <Title>{all.length === 1 ? 'An order was received' : `${all.length} orders were received`}</Title>
      <div className="list">
        {all.map((n) => (
          <NeedLine key={n.id} n={n} />
        ))}
      </div>
    </Pane>
  ) : null;
}
/** The place of the one sentence, as high as it, until it is there. */
function LineRoom(of: { trades: boolean; calm: boolean }): JSX.Element {
  const { title, words, press } = useRoomCard(usePlug(), of),
    open = useOpen();
  return (
    <Pane className="needs calm one-line-pane" label="Account status">
      <Title>{title}</Title>
      {press ? (
        <div className="one-line-body">
          <p className="one-line-copy">{words}</p>
          <button type="button" className="press one-line-cta" onClick={() => open('', press.page)}>
            {press.act}
          </button>
        </div>
      ) : (
        <div className="list">
          <p className="words">{words}</p>
        </div>
      )}
    </Pane>
  );
}
/** Only subscribe to the summary when the calm card actually needs its sentence. */
function CalmLeaving({ why, walk, safe }: { why: string | null; walk: Walk | null; safe: SafeNote }): JSX.Element {
  const plug = usePlug(),
    leaving = useKnown(why ? undefined : plug.leaving),
    asked = useAsked(plug);
  return (
    <p className="words">
      {why ?? safe.words + ((leaving && staysWords(leaving, walk)) ?? pendingNote(!!plug.money, asked)) + aloneBut(walk) + aheadOf(walk)}
    </p>
  );
}
function OneLineNeed({ line, onLater }: { line: Line; onLater: (line: Line) => void }): JSX.Element {
  const plug = usePlug();
  const open = useOpen();
  const house = useContext(HouseIs);
  const page = pageForLine(plug, line);
  const act = (): void => {
    if (page) {
      open('', page);
      return;
    }
    if (!line.press || (isOpen(line.press) && line.press.open === 'dismiss')) {
      plug.lines?.dismiss(line);
      return;
    }
    const room = roomForLine(line);
    if (room) {
      house.leave?.(room);
      return;
    }
    if (isOpen(line.press) && line.press.open === 'day-limit') {
      house.finds.say(limitAsked(line.press));
    }
  };
  const told = isTold(line),
    title = told ? toldTitle(line) : 'Needs you';
  return (
    <Pane className={told ? 'needs one-line-pane' : 'needs warm one-line-pane'} needs={!told} label={title}>
      <Title
        more={
          urgencyOf(line) !== 'forced' && line.press !== null && !told ? (
            <button
              type="button"
              className="dim"
              onClick={() => {
                onLater(line);
                plug.lines?.ignore(line);
              }}
            >
              Later
            </button>
          ) : null
        }
      >
        {title}
      </Title>
      <div className="one-line-body">
        <p className="one-line-copy">{line.words}</p>
        {line.button ? (
          <button type="button" className="press one-line-cta" onClick={act}>
            {line.button}
          </button>
        ) : null}
      </div>
    </Pane>
  );
}
/** `place`: it stands where the one sentence comes, and is as high, so that nothing under it moves when one takes the other's place. */
function Needs({ all, place = false }: { all: readonly Need[]; place?: boolean }): JSX.Element {
  const plug = usePlug(),
    todo = known(plug.daily?.todo.read())?.filter((t) => t.state === 'open') ?? [],
    who = useKnown(plug.who),
    unread = useWhy('Your account', plug.positions, plug.holdings, plug.dangers),
    trades = (known(plug.positions.read()) ?? []).length > 0,
    unsure = useUnconfirmed(plug, trades),
    why = unread ?? unsure,
    walk = useAlone(plug, trades && !all.length && !why),
    safe = useSafeNote(plug),
    asked = useAsked(plug);
  if (all.length)
    return (
      <Pane className={`needs warm${place ? ' one-line-pane' : ''}`} needs label="Needs you">
        <Title more={all.some((n) => n.cost) ? <span className="dim">could cost</span> : null}>
          {all.length === 1 ? '1 item to review' : `${all.length} items to review`}
        </Title>
        <div className="list">
          {all.map((n) => (
            <NeedLine key={n.id} n={n} />
          ))}
        </div>
      </Pane>
    );
  const starts = !trades && todo.length > 0 && !why && plug.positions.read().is === 'known' && plug.holdings.read().is === 'known';
  return (
    <Pane className={`needs calm${place ? ' one-line-pane' : ''}`} label="Account status">
      <Title>{why && !starts ? 'Account status' : trades || !todo.length ? aloneTitle(trades, walk, safe, asked) : 'Where to begin'}</Title>
      <div className="list">
        {!starts ? (
          <CalmLeaving why={why} walk={walk} safe={safe} />
        ) : (
          todo.map((t, i) => (
            <Item
              key={t.id}
              className="need"
              to={
                t.id === 'money'
                  ? { k: 'add' }
                  : t.id === 'trade'
                    ? FIRST_TRADE
                    : t.id === 'alert'
                      ? { k: 'alert', id: 'BTC', market: 'BTC-PERP' }
                      : { k: 'coin', id: 'BTC' }
              }
            >
              <Sign of="go" />
              <span className="name">
                <b>{t.title}</b>
                <small>{t.words}</small>
              </span>
              {i ? null : <em>Begin</em>}
            </Item>
          ))
        )}
        {/* What an order needs besides the wallet is asked in its review. */}
        {who?.next?.wallet ? (
          <Item press={() => void who.next!.start()} className="need">
            <Sign of="person" />
            <span className="name">
              <b>{who.next.words}</b>
            </span>
          </Item>
        ) : null}
      </div>
    </Pane>
  );
}
/** The price moves, and with it the figure and the move it stands for. */
const Cost = ({ need }: { need: Need }): JSX.Element => {
  const plug = usePlug();
  useLive(plug.dangers);
  return <>{costOf(needs(plug).find((n) => n.id === need.id) ?? need)}</>;
};

/** First what has a time, then what waits for a price, the nearest first. The dot stands the nearer the sooner. */
function Coming({
  all,
  short,
  from,
}: {
  all: readonly Soon[];
  short: boolean;
  /** From when they are, while the newest are read. */ from: string | undefined;
}): JSX.Element {
  const plug = usePlug();
  const box = useRef<HTMLDivElement>(null),
    open = useOpen(),
    [fit, setFit] = useState<number>();
  // Even a single-line item is at least 30px tall. Bound the work, then measure the actual wrapped rows.
  const rows = all.slice(0, Math.ceil(innerHeight / 30));
  useOnLayout(
    rows.map((x) => x.id),
    () => {
      const list = box.current;
      if (!list) return;
      const items = [...list.querySelectorAll(':scope > .soon')];
      const measure = () => {
        const bottom = list.getBoundingClientRect().bottom;
        const cut = items.findIndex((row) => row.getBoundingClientRect().bottom > bottom);
        setFit(cut < 0 ? items.length : cut);
      };
      measure();
      const changes = new ResizeObserver(measure);
      changes.observe(list);
      for (const item of items) changes.observe(item);
      return () => changes.disconnect();
    },
  );
  const count = fit !== undefined && fit < all.length ? (fit ? `the next ${fit} of ${all.length}` : `${all.length} upcoming`) : '';
  return (
    <Pane className={`coming${short ? ' short' : ''}${short && all.length > 4 ? ' many' : ''}`} label="Upcoming">
      <Title
        opens="next"
        press={() => open('', { k: 'next' })}
        more={<span className="dim">{[from, count].filter(Boolean).join(' · ') || 'Change from now'}</span>}
      >
        Upcoming
      </Title>
      <div className="list" ref={box} data-ahead="coming">
        {rows.map((x, i) => (
          <Item key={x.id} to={x.page} className={`soon${x.until ? ' timed' : ''}${fit !== undefined && i >= fit ? ' beyond' : ''}`}>
            {x.face}
            <span className="name">
              <span>{x.name}</span>
              {x.at && x.market ? (
                <small>
                  <WaitsAt market={x.market} at={x.at} />
                </small>
              ) : null}
            </span>
            <Brings x={x} className="n" />
            <span className="n far">
              {x.late ? 'late' : x.until ? <Left to={x.until} /> : x.market && x.at ? <Away id={x.market} to={x.at} /> : ''}
            </span>
          </Item>
        ))}
        {all.length ? null : <Why {...waitingFor(plug, true)} />}
      </div>
    </Pane>
  );
}

/** One sum for the time they weren't here, and what it is made of: coins, trades, then what went off by itself. The lines add up to the sum. */
export function While(): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    { from, away, came, is, checking, blank, without, last, still, why, of } = useSince(),
    lines = useKnown(plug.money?.activity({ from, what: 'trades' }))?.lines,
    ended = useKnown(plug.trades),
    again = useAgainSince(from, came),
    big = innerHeight > 1300,
    slim = innerWidth < 1300,
    t = is ? told(is, big ? 5 : 3) : null;
  // A sale for their loan is no trade of theirs, and comes before those.
  const sales = useSomeRead(plug.events).filter((e) => e.forLoan && e.at > from && e.at < came);
  const trading = (lines ?? known(plug.events.read()) ?? []).filter(
    (e) => e.at > from && e.at < came && e.what !== 'funding' && e.state === 'done' && e.market && !/ (opened|increased)/.test(e.words),
  );
  const did: readonly (Event | (typeof trading)[number])[] = [...sales, ...trading].slice(0, big ? 5 : 2);
  const trades = !!is && hasTrades(plug, is, blank, did),
    sum = (v: Dec, at = ''): JSX.Element =>
      blank ? <span className={`${at} dim`}>–</span> : <span className={`${at} ${tone(v)}`}>{cash(v, true)}</span>;
  // They stand there also when nobody can say what the day came to: that they happened is known.
  const happened = did.map((e) => (
    <Item key={e.id} to={{ k: 'line', id: e.id }} className="soon">
      {e.market ? <Face of={baseOf(plug, e.market)} share={share(plug, e.market)} /> : <Face of={('forLoan' in e && e.forLoan) || ''} />}
      <span className="name dim">{(e.market && (swapped(plug, e) ?? byItsStop(e, ended, baseOf(plug, e.market)))) || plain(e.words)}</span>
      <span className="n far">{when(e.at)}</span>
    </Item>
  ));
  // The way back into the largest loss of that time, once ten minutes of prices have followed it.
  const lived = again ? (
    <Item press={again} className="soon">
      <Sign of="clock" />
      <span className="name">{AGAIN}</span>
    </Item>
  ) : null;
  return (
    <Pane className="while" label="Since you left">
      <Title
        opens={away ? 'away' : 'activity'}
        press={() => open('', away ? { k: 'away' } : { k: 'activity' })}
        more={
          is ? (
            <>
              {last ? <span className="dim">{slim ? last.replace(' the newest', '') : last} </span> : null}
              {sum(is.made)}
            </>
          ) : null
        }
      >
        {away ? `Since you left, ${long(Date.now() - from)} ago` : 'In the last 24 hours'}
      </Title>
      <div className="list">
        {!is || !t ? (
          <>
            {happened}
            {lived}
            {why ? <p className="words">{notYet(why)}.</p> : <WhatChanged of={[plug.account, of]} />}
          </>
        ) : (
          <>
            {t.each.map((x) => (
              <Item key={x.asset} to={{ k: 'coin', id: x.asset }} className="soon">
                <Face of={x.asset} />
                <span className="name">{x.name}</span>
                {sum(x.made, 'n')}
                <span className="n far">{blank || x.share === null ? '' : pct(String(x.share), 1)}</span>
              </Item>
            ))}
            {t.unread.map((x) => (
              <Item key={x.asset} to={{ k: 'coin', id: x.asset }} className="soon">
                <Face of={x.asset} />
                <span className="name">{x.name}</span>
                <span className="n">–</span>
                <span className="n far" />
              </Item>
            ))}
            {t.more > 0 || Number(t.rest) ? (
              <Item to={{ k: 'worth' }} className="soon">
                <Sign of="line" />
                <span className="name">{t.name}</span>
                {sum(t.rest, 'n')}
                <span className="n far" />
              </Item>
            ) : null}
            {trades ? (
              <Item to={{ k: 'activity' }} className="soon">
                <Sign of="chart" />
                <span className="name">Your trades and other fees</span>
                {sum(is.trades, 'n')}
                <span className="n far" />
              </Item>
            ) : null}
            {happened}
            {lived}
            {without ? (
              <p className="words">{without}</p>
            ) : !t.each.length && !Number(t.rest) && !trades && !did.length ? (
              <p className="words">{still}</p>
            ) : null}
          </>
        )}
      </div>
      <Holds name="while" waits={!is || !lines || checking} />
    </Pane>
  );
}

function Sum(): JSX.Element {
  const scenario = useScenario();
  const reading = useReading();
  const plug = usePlug(),
    a = usePart(plug.account, (x) => x.openProfit),
    made = 'value' in a ? a.value : null;
  if (scenario) return <span className={tone(scenario.result?.profit)}>{cash(scenario.result?.profit, true)}</span>;
  if (reading?.project && reading.account && reading.answer?.trades) {
    const open = reading.account.openProfit,
      amount = open === null ? null : add(open, heldOnly(reading.answer, reading.answer.trades));
    return <span className={tone(amount)}>{cash(amount, true)}</span>;
  }
  return (
    <At
      of={(t) =>
        money(
          someRead(plug.positions.read()).reduce<number | null>((n, p) => {
            const v = t.trade(p.market).made;
            return v === null ? n : (n ?? 0) + v;
          }, null),
          true,
        )
      }
    >
      {made ? <span className={tone(made)}>{cash(made, true)}</span> : null}
    </At>
  );
}
/** How many characters stand under a trade's name, and one more for when it grows: the longest makes the column, so no amount is cut off. */
const lengthOf = (p: Position): number => `${p.side} ${p.leverage}×, ${whole(p.value)}`.length + 1;
/** A row hears every price and draws only when one of its own words changed. */
const said = (k: Known<string>): string[] => ('value' in k ? k.value.split('|') : []);
const Trade = memo(function Trade({ id }: { id: MarketId }): JSX.Element {
  const reading = useReading(),
    copiedAt = useCopiedAt(),
    scenario = useScenario(),
    projected = scenario ? scenario.result?.ends.get(id) : reading?.projected(id);
  const plug = usePlug(),
    of = (): Position | undefined => known(plug.positions.read())?.find((x) => x.market === id),
    b = baseOf(plug, id),
    then = useWould((t) => t.trades.get(id));
  const [side, lever, worth, made, madeIs, share_, shareIs, yours] = said(
    usePart(plug.positions, (all) => {
      const p = all.find((x) => x.market === id);
      return p
        ? [
            p.side,
            p.leverage,
            whole(p.value),
            cash(madeInCents(p), true),
            tone(madeInCents(p)),
            p.share ? pct(p.share, 1) : '',
            p.share ? tone(p.share, 3) : '',
            openedHere(p, copiedAt) ? 'yours' : '',
          ].join('|')
        : '';
    }),
  );
  const p = then ? of() : undefined;
  if (!scenario && !reading && then && p) return <Then id={id} t={then} was={p.value} lever={p.leverage} />;
  return (
    <Item
      {...(reading ? { press: () => reading.choose(id), chosen: reading.focus?.market === id } : { to: coinOf(plug, id) })}
      className={reading?.focus?.market === id ? 'trade ft-chosen' : 'trade'}
    >
      <Face of={b} share={share(plug, id)} />
      <span className="name">
        <b>
          {b}
          {yours ? <i className="ft-yours">By you</i> : null}
        </b>
        <small>
          {side ? (
            <>
              <span className={side}>{side === 'long' ? 'Long' : 'Short'}</span> {lever}×,{' '}
              {scenario ? priced(marketsBy(plug).get(id) ?? null, projected?.price) : worth}
            </>
          ) : (
            ''
          )}
        </small>
      </span>
      <Track id={id} projected={projected?.price} />
      <span className="two">
        <b>
          <At of={(t) => tradeMade(t, id)}>
            {projected ? (
              <span className={tone(projected.profit)}>{cash(projected.profit, true)}</span>
            ) : scenario ? (
              '–'
            ) : side ? (
              <span className={madeIs}>{made}</span>
            ) : (
              ''
            )}
          </At>
        </b>
        <small>
          <At of={(t) => tradeShare(t, id)}>
            {scenario ? (
              projected ? (
                exitWord(projected.ends, side === 'long' || side === 'short' ? side : undefined)
              ) : (
                'Unknown'
              )
            ) : projected ? (
              projected.ends ? (
                metNoun(projected.ends)
              ) : (
                'projected'
              )
            ) : share_ ? (
              <span className={shareIs}>{share_}</span>
            ) : (
              ''
            )}
          </At>
        </small>
      </span>
    </Item>
  );
});
/** One of the last visit (`useLastVisit`). It opens its coin and does nothing else. */
function LastTrade({ p }: { p: Position }): JSX.Element {
  const plug = usePlug(),
    b = baseOf(plug, p.market);
  return (
    <Item to={coinOf(plug, p.market)} className="trade">
      <Face of={b} share={share(plug, p.market)} />
      <span className="name">
        <b>{b}</b>
        <small>
          <span className={p.side}>{p.side === 'long' ? 'Long' : 'Short'}</span> {p.leverage}×, {whole(p.value)}
        </small>
      </span>
      <span className="track" />
      <span className="two">
        <b>
          <span className={tone(madeInCents(p))}>{cash(madeInCents(p), true)}</span>
        </b>
        <small>{p.share ? <span className={tone(p.share, 3)}>{pct(p.share, 1)}</span> : ''}</small>
      </span>
    </Item>
  );
}
/** The same trade as it would stand after what is typed at the top. Nothing of it was sent. */
function Then({ id, t, was, lever }: { id: MarketId; t: TradeThen; was: Dec | null; lever: Dec | null }): JSX.Element {
  const plug = usePlug(),
    b = baseOf(plug, id),
    gone = isZero(t.size);
  return (
    <Item to={coinOf(plug, id)} className="trade would">
      <Face of={b} share={share(plug, id)} />
      <span className="name">
        <b>{b}</b>
        <small>
          <span className={t.side}>{t.side === 'long' ? 'Long' : 'Short'}</span>
          {lever ? ` ${lever}×` : null}
          {was ? (
            <>
              , <i>{whole(was)}</i>
            </>
          ) : null}
        </small>
      </span>
      {gone ? <span className="gone">closed</span> : <Track id={id} would={t} />}
      <span className="two">
        <b>{gone ? '' : whole(t.value)}</b>
        <small>{t.brings ? <span className={tone(t.brings)}>{cash(t.brings, true)}</span> : 'worth then'}</small>
      </span>
    </Item>
  );
}
/** A trade that isn't there yet takes its place among the others while it is typed. */
function Coming1(): JSX.Element | null {
  const t = useWould((x) => [...x.trades.values()].find((y) => y.fresh));
  return t?.fresh ? <Fresh t={t} fresh={t.fresh} /> : null;
}
const Fresh = ({ t, fresh }: { t: TradeThen; fresh: NonNullable<TradeThen['fresh']> }): JSX.Element => (
  <Then id={fresh.market} t={t} was={null} lever={useFreshLeverage(fresh)} />
);
const summed = (all: readonly (Dec | null | undefined)[]): Dec | null =>
  all.length && all.every((x) => x) ? (all as Dec[]).reduce((a, b) => add(a, b)) : null;
export const Have = memo(function Have({ asset, name }: { asset: string; name: string }): JSX.Element {
  const plug = usePlug(),
    a = known(plug.daily?.asset(asset).read()),
    id = a?.id ?? asset,
    market = a?.own ?? a?.main,
    m = useMarket(market ?? 'BTC-PERP'),
    path = useKnown(plug.daily?.paths?.('1D'))?.[id];
  const [has, price, made, madeIs, worth, moved, movedIs] = said(
    usePart(seenOf(plug).holdings, (h) => {
      const all = countedIn(h).filter((x) => x.asset === asset),
        x = all[0],
        day = summed(all.map((y) => y.day)),
        v = summed(all.map(inCents));
      return x
        ? [
            many(summed(all.map((y) => y.amount))!, 5),
            x.price ? priced(m, x.price) : '',
            day ? cash(day, true) : '',
            day ? tone(day) : '',
            v ? cash(v) : '–',
            x.change24h ? pct(x.change24h) : '',
            x.change24h ? tone(x.change24h, 4) : '',
          ].join('|')
        : '';
    }),
  );
  const then = useWould((t) => t.coins.get(asset));
  const scenario = useScenario(),
    at = scenario?.result?.coins.get(asset);
  return (
    <Item to={{ k: 'coin', id: asset }} className={`have${then ? ' would' : ''}`}>
      <Face of={asset} />
      <span className="name">
        <Fits of={name} short={calls({ name, symbol: asset }).brief} />
        <small data-own>
          {scenario ? (
            at ? (
              many(at.amount, 5)
            ) : (
              '–'
            )
          ) : has ? (
            then ? (
              <>
                <i>{has}</i> {many(then.amount, 5)}
              </>
            ) : (
              has
            )
          ) : (
            ''
          )}
        </small>
      </span>
      <span className="n each">
        <At
          of={(t) => {
            const v = t.each(asset);
            return [v ? priced(m, String(v)) : ''];
          }}
        >
          {scenario ? priced(m, at?.price) : price}
        </At>
      </span>
      <Small path={path} m={m} tone={(movedIs ?? '') as 'up'} />
      <span className="n made">
        <At of={() => ['']}>
          {scenario ? (
            <span className={tone(at?.change)}>{cash(at?.change, true)}</span>
          ) : made ? (
            <span className={madeIs}>{made}</span>
          ) : (
            ''
          )}
        </At>
      </span>
      <span className="n">
        {scenario ? cash(at?.value) : then ? cash(then.value) : <At of={(t) => coinWas(t, asset)}>{worth ?? '–'}</At>}
      </span>
      <span className="n far">
        <At of={(t) => went(t, asset)}>{scenario ? null : moved ? <span className={movedIs}>{moved}</span> : ''}</At>
      </span>
    </Item>
  );
});
function Cash({ where }: { where: Holding['where'] }): JSX.Element {
  const scenario = useScenario();
  const plug = usePlug(),
    k = usePart(seenOf(plug).holdings, (h) => {
      const x = h.find((y) => y.asset === 'USDC' && y.where === where && !y.onItsWay);
      return [(x && liesThere(x)) ?? '', x?.borrowed?.cents ?? '0'].join('|');
    }),
    [has = '', borrowed] = ('value' in k ? k.value : '').split('|'),
    then = useWould((t) => t.cash.get(where)),
    /** Where the dollars of an account lie that is only read is no page of anybody here. */ read = !!useReading()?.snapshot;
  return (
    <Item to={read ? undefined : placePage(where)} className={`have${then ? ' would' : ''}`}>
      <Face of="USDC" />
      <span className="name">
        {PLACE[where]}
        {then && has ? (
          <small>
            <i>{cash(has)}</i>
          </small>
        ) : null}
      </span>
      <span className="n">
        {scenario ? (
          cashThere(scenario, where, has, borrowed)
        ) : then && has ? (
          cash(add(has, then))
        ) : (
          <At of={(t) => money(t.cash(where))}>{has ? cash(has) : '–'}</At>
        )}
      </span>
      <span className="n far" />
    </Item>
  );
}

/** What they follow without owning it, and what the world does: four or eight small windows. */

/** What moves furthest today, among what is traded enough to count, and how far that is against its usual day. `busy`: what is traded most, where the other list stands already. */
function Movers({ busy = false }: { busy?: boolean }): JSX.Element {
  const plug = usePlug(),
    open = useOpen(),
    board = useKnown(plug.daily?.board),
    assets = useKnown(plug.daily?.assets),
    paths = useKnown(plug.daily?.paths?.('1D')),
    [box, { h }] = useSize<HTMLDivElement>('observed', busy ? 'busy' : 'movers');
  const list = useMemo(
    () =>
      (assets ?? [])
        .filter((a) => !/ - /.test(a.name ?? '') && board?.rows[a.id]?.counts && board.rows[a.id]!.day)
        .sort((a, b) =>
          busy
            ? toPixel(board!.rows[b.id]!.volume ?? '0') - toPixel(board!.rows[a.id]!.volume ?? '0')
            : Math.abs(Number(dayIn(board!.rows[b.id]).move)) - Math.abs(Number(dayIn(board!.rows[a.id]).move)),
        )
        .slice(0, 40),
    [assets, board, busy],
  );
  // a board without a single move is one whose prices haven't come, not a quiet day
  const moves = assets?.some((a) => board?.rows[a.id]?.day) === true;
  return (
    <Pane className="movers" label={busy ? 'Traded most' : 'Moving most'}>
      <Title
        opens="markets"
        press={() => open('', { k: 'markets' })}
        more={<span className="dim">{busy ? 'in 24 hours' : 'today vs. a usual day'}</span>}
      >
        {busy ? 'Traded most' : 'Moving most'}
      </Title>
      <div className="list" ref={box} data-ahead={busy ? 'busy' : 'movers'}>
        {list.slice(0, Math.max(h ? 1 : 3, Math.floor(h / 30))).map((a) => (
          <Item key={a.id} to={{ k: 'coin', id: a.id }} className="soon">
            <Face of={a.symbol} share={a.group === 'stock'} />
            <span className="name">{a.name ?? a.symbol}</span>
            <SmallOf id={a.main} path={paths?.[a.id]} />
            <span className="n">
              <Moved id={a.main} />
            </span>
            <span className="n far" data-open={busy || undefined}>
              {busy
                ? brief(board?.rows[a.id]?.volume ?? '0')
                : board?.rows[a.id]?.times
                  ? `${Number(board.rows[a.id]!.times).toFixed(1)}×`
                  : ''}
            </span>
          </Item>
        ))}
        {list.length ? null : (
          <Why
            what="What moved"
            of={[plug.daily?.assets, plug.daily?.board]}
            none={moves ? 'No major moves in 24h.' : '24h changes unavailable.'}
          />
        )}
      </div>
    </Pane>
  );
}
const NO_DOORS: readonly Door[] = [];
/** The least room kept for the line under what they own that says what is beside it. In a narrow card it takes more than one line, and then its own height counts. */
const BESIDE = 26;
/** What else can be done here, each with what it does. What goes on already stands first, and brighter. */
const Doors = ({ all }: { all: readonly Door[] }): JSX.Element => (
  <Pane className="doors-card" label={DOORS_TITLE}>
    <Title>{DOORS_TITLE}</Title>
    <div className="list">
      {all.map((one) => (
        <Item key={one.name} press={one.go} className={`also-can${one.on ? ' goes' : ''}`} title={one.tells}>
          <Sign of={one.sign} />
          <span className="name">{one.name}</span>
          <span className="does">{one.tells}</span>
        </Item>
      ))}
    </div>
  </Pane>
);
/** The same in a window without room for the card. */
const SmallDoors = ({ all }: { all: readonly Door[] }): JSX.Element => (
  <nav className="doors" aria-label={DOORS_TITLE}>
    {all.map((one) => (
      <button key={one.name} type="button" className="beside" onClick={one.go}>
        {one.name}
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M6 3.500 10.500 8 6 12.500" />
        </svg>
      </button>
    ))}
  </nav>
);
/** For who owns little yet: the coins most people begin with, one press from buying. */
export function Offers({
  has,
  ahead,
}: {
  has: readonly string[];
  /** Its box, where the room is built ahead. */ ahead?: string;
}): JSX.Element {
  const plug = usePlug(),
    assets = useKnown(plug.daily?.assets),
    board = useKnown(plug.daily?.board),
    paths = useKnown(plug.daily?.paths?.('1D')),
    [box, { h }] = useSize<HTMLDivElement>('observed', ahead),
    list = useKept([assets, board, has.join()], () =>
      biggest(assets ?? [], (a) => toPixel(board?.rows[a.id]?.volume ?? '0')).filter((a) => !has.includes(a.symbol)),
    );
  return (
    <div className="list" ref={box} data-ahead={ahead}>
      {list.slice(0, Math.max(3, Math.floor(h / 34))).map((a) => (
        <Item key={a.id} to={{ k: 'swap', id: a.id, way: 'buy' }} className="have">
          <Face of={a.symbol} />
          <span className="name">
            {a.name ?? a.symbol}
            <small>{a.name && a.name !== a.symbol ? a.symbol : ''}</small>
          </span>
          <SmallOf id={a.main} path={paths?.[a.id]} />
          <span className="n">
            <Price id={a.own ?? a.main} />
          </span>
          <span className="n far">
            <Moved id={a.main} />
          </span>
          <em>Buy</em>
        </Item>
      ))}
      {list.length ? null : (
        <Why what="The coins" of={[plug.daily?.assets]} none={`No ${has.length ? 'other ' : ''}coin to buy here right now.`} />
      )}
    </div>
  );
}
const Offer = ({ has }: { has: readonly string[] }): JSX.Element => (
  <Pane className="offer" label="Coins you can own">
    <Title>Coins you can own</Title>
    <Offers has={has} ahead="offers" />
  </Pane>
);
