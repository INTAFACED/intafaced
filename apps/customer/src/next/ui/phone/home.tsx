import { useHomeDollars } from '../columns/home-dollars.ts';
import { SpreadRows } from '../columns/spread';
import { useTradeNeeds, TradeRisks, type RiskInTrade } from '../first/trade-risks.tsx';
import { calls } from '../../base/calls.ts';
import { isWeak } from '../../base/cover.ts';
import { Holds, useExpected } from '../columns/holds.tsx';
import { asSeen, useLastTrades } from '../columns/last-trades.ts';
import { isWithout } from '../../base/fired.ts';
import { opens } from '../../base/opens.ts';
import { metNoun, stopAction, stopCap } from '../../base/stop-words.ts';
import { FIRST_TRADE, TwoDoors, useDoorsOn } from '../first/doors.tsx';
import { useFirst } from '../first/entry.ts';
import { PriceNotice, useScenario, cashThere, exitWord } from '../first/scenario.tsx';
import { FirstHome, useCopiedAt, useReading } from '../first/reading.tsx';
import { openedHere, ownFirst } from '../first/opened-here.ts';
import { Balance, Welcome } from '../first/welcome.tsx';
/**
 * Home on the phone: in three seconds what you have, what needs you and how your trades stand; then what is yours, the world, and what comes
 * and came by itself. The total leads and lies straight on the liquid. Everything else is quiet glass under it.
 */
import { numberWords } from '../columns/locale.ts';
import {
  useCallback,
  Fragment,
  memo,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type ReactNode,
} from 'react';
import { heldOnly } from '../../base/if-moved.ts';
import { add, isZero, toPixel } from '../../base/dec.ts';
import { isOpen, isTold, toldTitle, urgencyOf } from '../../base/one-line.ts';
import { opensAt } from '../../base/reviews.ts';
import type { Line as OneLine } from '../../plug/lines.ts';
import {
  pendingNote,
  pageForLine,
  roomForLine,
  useHomeOneLine,
  putOff,
  useLineRoom,
  useRoomCard,
  type SetStop,
} from '../columns/one-line.ts';
import { countedIn, inCents, liesThere, madeInCents } from '../../base/total.ts';
import { short } from '../../base/format.ts';
import { usePricesOf, useUnsure } from '../../base/prices.ts';
import { still as stillLive, someRead } from '../../base/known.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import type { Dec, Event, Holding, Live, MarketId, Plug, Position } from '../../plug.ts';
import type { Back } from '../../plug/markets.ts';
import type { Walk } from '../../plug/waits.ts';
import { AGAIN, useAgainSince } from '../columns/again.ts';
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
import { leads, sells, sendable } from '../columns/can.ts';
import {
  Away,
  Face,
  HouseIs,
  Left,
  Moved,
  MovedIn,
  Price,
  Sign,
  WaitsAt,
  biggest,
  costOf,
  long,
  marketsBy,
  plain,
  seenOf,
  useMarket,
  useKnown,
  useSomeRead,
  usePlug,
  when,
} from '../columns/kit.tsx';
import { cash, many, pct, priced, tone, whole } from '../columns/figure.ts';
import { Beside } from '../columns/beside.tsx';
import { DOORS_TITLE, useDoors } from '../columns/doors.tsx';
import { Brings, useShares, soon, swapped, useSoonLines } from '../columns/home.tsx';
import { Mark } from '../columns/mark.tsx';
import { EndedIdeas } from '../columns/ended-way.ts';
import { useLeft } from '../columns/left.ts';
import { WhatChanged, Why, useListedThen, useUnconnected, useWhy } from '../columns/state.tsx';
import { At, coinWas, money, tradeMade, tradeShare, went } from '../columns/times.tsx';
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
import { hasTrades, told, useSince } from '../glass/since.ts';
import { shadeOf, useLook } from '../glass/tone.ts';
import { usePay, usePayRoom } from '../pay/here.ts';
import { PhoneAsks } from '../pay/lines.tsx';
import { Me } from '../glass/me.tsx';
import { Track } from '../glass/parts.tsx';
import { Small, useSinceTone } from '../glass/small.tsx';
import type { TradeThen } from '../glass/would.ts';
import { useFreshLeverage, useWould } from '../glass/would-is.ts';
import { useOpens, type Any } from './opens.ts';
import { BehindSheet, Pane } from './pool.tsx';
import { Scrub, TotalAlone } from './scrub.tsx';
import { useKept } from '../columns/kept.ts';
import { byItsStop } from '../columns/trade-line.ts';
import { Today, useVisits } from '../columns/today.tsx';
import { Again, Offer, useTen } from './ten/offer.tsx';
import { toOwnTrades } from '../replay/own-trades.ts';
import { Feedback } from '../../base/feedback.tsx';

export const PLACE = {
  trading: 'Dollars in trading',
  wallet: 'Dollars in your wallet',
  spending: 'In Spending',
  savings: 'Savings',
  protected: 'Protected money',
  ideas: 'Ideas and copies',
  orders: 'Dollars for orders from your wallet',
} as const;
export const isShare = (plug: Plug, m: MarketId): boolean => marketsBy(plug).get(m)?.group === 'stock';
/** The four things done most, the same on Home, in Money and under the line. */
export const PRESSES: readonly (readonly [string, string, Page])[] = [
  ['Add', 'in', { k: 'add' }],
  ['Send', 'person', { k: 'people' }],
  ['Withdraw', 'out', { k: 'shift', from: 'trading', to: 'wallet' }],
  ['Buy', 'wallet', { k: 'markets', buy: true }],
];
/** Where people pay each other by name, that comes first. An address is one press further. */
const PAY: (typeof PRESSES)[number] = ['Pay', 'person', { k: 'pay' }];

/** One line for a thumb: a mark, a name with a line under it, a drawn way, and two figures at the right. */
export function Line({
  face,
  name,
  sub,
  mid,
  b,
  d,
  to,
  press,
  chosen,
  className = '',
}: {
  face?: ReactNode;
  name: ReactNode;
  sub?: ReactNode;
  mid?: ReactNode;
  b?: ReactNode;
  d?: ReactNode;
  to?: Any | null;
  press?: () => void;
  /** Of rows that choose instead of leading somewhere: whether this is the one. */ chosen?: boolean;
  className?: string;
}): JSX.Element {
  const open = useOpens(),
    cls = `ln-row ${className}`;
  const inside = (
    <>
      {face ? <span className="lf">{face}</span> : null}
      <span className="ln">
        <b>{name}</b>
        {sub ? <small>{sub}</small> : null}
      </span>
      {mid}
      {b !== undefined || d !== undefined ? (
        <span className="lb">
          <b>{b}</b>
          {d ? <small>{d}</small> : null}
        </span>
      ) : null}
    </>
  );
  return to || press ? (
    <button type="button" className={cls} aria-pressed={chosen} data-goes={opens(to)} onClick={() => (to ? open(to, -1) : press?.())}>
      {inside}
    </button>
  ) : (
    <div className={cls}>{inside}</div>
  );
}
export const Title = ({ children, more, to }: { children: ReactNode; more?: ReactNode; to?: Any | undefined }): JSX.Element => {
  const open = useOpens(),
    inside = (
      <>
        <h2>
          {children}
          {to ? (
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="M6 3.500 10.500 8 6 12.500" />
            </svg>
          ) : null}
        </h2>
        {more ? <span>{more}</span> : null}
      </>
    );
  return to ? (
    <button type="button" className="ttl" data-goes={opens(to)} onClick={() => open(to, -1)}>
      {inside}
    </button>
  ) : (
    <div className="ttl">{inside}</div>
  );
};

/** A line that a thumb pushes to the left for its quick actions. They come in from the edge as the line gives way. A tap elsewhere on it, or a push back, puts it away. */
export function Swipe({ acts, children }: { acts: readonly (readonly [string, Any, string?])[]; children: ReactNode }): JSX.Element {
  const el = useRef<HTMLDivElement>(null),
    [out, set] = useState(false),
    open = useOpens(),
    W = acts.length * 68 + 8;
  useEffect(() => {
    const box = el.current!,
      inner = box.firstElementChild as HTMLElement;
    let x0 = 0,
      y0 = 0,
      dx = 0,
      base = 0,
      taking = false,
      may = false;
    const start = (e: TouchEvent): void => {
      // Two fingers enlarge the page.
      if (e.touches.length > 1) return void (may = false);
      const t = e.touches[0]!;
      x0 = t.clientX;
      y0 = t.clientY;
      dx = 0;
      taking = false;
      may = !(e.target as HTMLElement).closest('.sw-acts');
      base = box.dataset['out'] ? -W : 0;
    };
    const move = (e: TouchEvent): void => {
      if (!may) return;
      const t = e.touches[0]!;
      dx = t.clientX - x0;
      const dy = t.clientY - y0;
      if (!taking) {
        if (Math.abs(dx) > 9 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          taking = true;
          inner.style.transition = 'none';
        } else if (Math.abs(dy) > 8) {
          may = false;
          return;
        } else return;
      }
      const to = base + dx,
        past = -W - to;
      e.preventDefault();
      inner.style.transform = `translate3d(${past > 0 ? -W - past * 0.25 : Math.min(0, to)}px,0,0)`;
    };
    const end = (): void => {
      if (!taking) return;
      taking = false;
      inner.style.transition = '';
      const now = base + dx < -W / 2;
      inner.style.transform = now ? `translate3d(${-W}px,0,0)` : '';
      if (now) box.dataset['out'] = '1';
      else delete box.dataset['out'];
      set(now);
    };
    box.addEventListener('touchstart', start, { passive: true });
    box.addEventListener('touchmove', move, { passive: false });
    box.addEventListener('touchend', end);
    box.addEventListener('touchcancel', end);
    return () => {
      box.removeEventListener('touchstart', start);
      box.removeEventListener('touchmove', move);
      box.removeEventListener('touchend', end);
      box.removeEventListener('touchcancel', end);
    };
  }, [W]);
  const shut = (): void => {
    const box = el.current!;
    delete box.dataset['out'];
    (box.firstElementChild as HTMLElement).style.transform = '';
    set(false);
  };
  return (
    <div
      className="swipe"
      ref={el}
      onClickCapture={(e) => {
        if (out && !(e.target as HTMLElement).closest('.sw-acts')) {
          e.preventDefault();
          e.stopPropagation();
          shut();
        }
      }}
    >
      <div className="sw-in">
        {children}
        <div className="sw-acts" style={{ width: W }} aria-hidden={!out}>
          {acts.map(([w, page, k]) => (
            <button
              key={w}
              type="button"
              tabIndex={out ? 0 : -1}
              className={k ?? ''}
              onClick={() => {
                shut();
                open(page, -1);
              }}
            >
              {w}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

const NONE: Live<null> = stillLive({ is: 'unknown', why: '' });
/** Reads a live list, and draws again only when what stands on the page would read otherwise, not with every price. */
const useSaid = <T,>(live: Live<T>, said: (v: T) => string): T | null => {
  usePart(live, said);
  return known(live.read());
};
/** What the page draws again for: another line, never another price. */
export const useLines = (plug: Plug): void => {
  useSoonLines(plug);
  usePart(plug.dangers, (d) => d.map((x) => x.kind + x.market + (x.fix ? 1 : 0)).join());
  usePart(plug.holds, heldLines);
  usePart(plug.became ?? (NONE as never), toldLines);
  usePart(seenOf(plug).holdings, (h) =>
    h
      .map((x) => (x.asset === 'USDC' ? `${x.asset}:${x.where}:${x.onItsWay ? 1 : 0}:${x.aside ? 1 : 0}` : x.asset + x.where + x.amount))
      .join(),
  );
  usePart(plug.events, (e) => e[0]?.id ?? '');
};
/** For a list: from a hundred thousand on nobody reads the cents, and the line needs the room. */
export const trim = (v: Dec, plus = false): string => (Math.abs(Number(v)) >= 100_000 ? whole(v, plus) : cash(v, plus));
/** What a trade is worth: "$12,020", and from a million on "$1.23M". */
const worthSaid = (v: Dec): string => (Math.abs(Number(v)) >= 1_000_000 ? `$${short(v)}` : whole(v));
/** As many names as have room, whole ones only. The line above says how many there are. */
export const fit = (names: readonly string[], most = 28): string => {
  let s = names[0] ?? '';
  for (const n of names.slice(1)) {
    if (s.length + n.length + 2 > most) break;
    s += `, ${n}`;
  }
  return s;
};
/** What the names and the worths of all trades need, so that every track begins at the same place. */
const wideOf = (plug: Plug, all: readonly { market: MarketId; value: Dec; leverage: string }[]): number =>
  Math.min(
    124,
    Math.max(
      64,
      ...all.map((p) => Math.max(worthSaid(p.value).length * 6.6 + 36, baseOf(plug, p.market).length * 8.8 + p.leverage.length * 8 + 16)),
    ),
  );
const worthOf = (all: readonly { asset: string; value: Dec | null }[], asset: string): number =>
  all.reduce((n, h) => (h.asset === asset ? n + Number(h.value ?? 0) : n), 0);

export function PhoneHome({ under }: { under: boolean }): JSX.Element {
  const first = useFirst();
  return (
    <FirstHome first={first}>
      <PhoneBody first={first} under={under} />
    </FirstHome>
  );
}
function PhoneBody({ first, under }: { first: ReturnType<typeof useFirst>; under: boolean }): JSX.Element {
  const covered = useContext(BehindSheet);
  const reading = useReading();
  const scenario = useScenario();
  const holdingsTitle = reading?.borrowed ? 'Account holdings' : 'What you own',
    listedThen = useListedThen();
  // An account that has just been read, or left again, begins at its top, wherever the button stood that was pressed.
  const page = useRef<HTMLDivElement>(null),
    isRead = !!reading,
    wasRead = useRef<boolean | null>(null);
  useLayoutEffect(() => {
    if (wasRead.current === isRead) return;
    wasRead.current = isRead;
    const room = page.current?.closest('.room');
    if (room) room.scrollTop = 0;
  }, [isRead]);
  const plug = usePlug(),
    open = useOpens(),
    isNew = useDoorsOn(first),
    [all, show] = useState(false),
    draft = useFresh(),
    fresh = reading ? null : draft;

  useLines(plug);
  useLeft(plug);
  // what stood here at the last visit stands from the first moment, and its title says that the newest is on its way
  const has = known(seenOf(plug).holdings.read()),
    holdings = has && countedIn(has),
    again = !!holdings?.length && plug.holdings.read().is === 'loading',
    lastTrades = useLastTrades(),
    last = reading ? null : lastTrades,
    positions = known(plug.positions.read()),
    { need, repairs, calm, unsure: calmBefore } = useTradeNeeds(reading?.snapshot ? [] : needs(plug), positions),
    standing = need.filter(isStanding),
    who = known(plug.who.read()),
    next = reading?.snapshot ? [] : soon(last ? asSeen(plug) : plug),
    stranger = useVisits(under),
    visits = stranger && !reading,
    recorded = useTen(plug, visits && !scenario),
    rawOneLine = useHomeOneLine(plug),
    // Until the wallet opens, Needs carries its button even when there is no warning.
    oneLineMode = Boolean(plug.lines?.on) && !who?.next?.wallet && !visits && !reading?.snapshot && !first.previewing && !scenario,
    oneLine = oneLineMode ? rawOneLine : null,
    /** Before the wallet is open nothing is lost: its one button stands above. */ shut = visits || !!who?.next?.wallet,
    noCoins = !shut && !holdings?.length && plug.holdings.read().is === 'unknown',
    noTrades = !shut && !last && plug.positions.read().is === 'unknown',
    unconnected = useUnconnected(),
    expected = useExpected() || last !== null,
    unsure = useUnsure(plug);
  const coins = useKept([holdings?.map((h) => h.asset + h.where + h.amount).join()], () =>
    [...new Map((holdings ?? []).filter((h) => h.asset !== 'USDC').map((h) => [h.asset, h])).values()].sort(
      (a, b) => worthOf(holdings!, b.asset) - worthOf(holdings!, a.asset),
    ),
  );
  const dollars = useHomeDollars(plug, holdings, !reading && !scenario);
  const copiedAt = useCopiedAt();
  const trades = useKept([positions?.map((p) => p.market + p.size + openedHere(p, copiedAt)).join()], () =>
    ownFirst(
      [...(positions ?? [])].sort((a, b) => Number(b.value) - Number(a.value)),
      copiedAt,
    ),
  );
  // `trades` keep the value they were sorted by. The rows show the newest one, so their room is counted from that.
  usePart(plug.positions, (all) => wideOf(plug, all));
  const [laterId, setLaterId] = useState<string | null>(null);
  useEffect(() => {
    if (laterId !== null && oneLine?.id !== laterId) setLaterId(null);
  }, [oneLine, laterId]);
  // What a stop sold or a limit held back asks for nothing, so it never stands in the place of what does.
  const phoneOneLine = oneLine && laterId !== oneLine.id && !(isTold(oneLine) && need.length > 0) ? oneLine : null;
  const { room, letGo } = useLineRoom(plug, phoneOneLine, { on: oneLineMode && laterId === null });
  const more = need.filter((n) => !isStanding(n)),
    others = more.length > 0,
    /** Only what an order they typed would open stands in the list of trades. */
    notSent = !!fresh?.fresh && !trades.length,
    /** Nothing needs a card of its own, so one line stands under the trades. Beside a trade that isn't protected it gives no all-clear, and it stays, so that nothing moves. Who holds nothing yet has their first coin there. */
    quiet = !need.length && !first.visible && !isNew && !reading && (trades.length > 0 || coins.length > 0 || expected);
  const ended = reading ? null : <EndedIdeas key="ended" Pane={Pane} Title={Title} />,
    /** An all-clear stands under the idea that ended, because it says that nothing else needs them. With a name of its own neither begins anew when they change places. */
    asks = (
      <Fragment key="asks">
        {oneLineMode ? (
          !phoneOneLine && !room && others ? (
            <Needs all={more} trades={trades.length > 0} />
          ) : quiet && !phoneOneLine && !room ? (
            <Quiet trades={trades.length > 0} calm={calm} />
          ) : null
        ) : quiet && trades.length && !who?.next?.wallet ? (
          <Quiet trades calm={calm} />
        ) : need.length || (!first.visible && !isNew && (calm || calmBefore)) ? (
          <Needs all={need} trades={trades.length > 0} />
        ) : null}
      </Fragment>
    );
  const mine = new Set([...coins.map((h) => h.asset), ...trades.map((p) => idOf(plug, p.market))]);
  const start =
    visits || (holdings && positions && !coins.length && !trades.length)
      ? biggest(known(plug.daily?.assets.read()) ?? [], (a) => toPixel(known(plug.daily?.board?.read())?.rows[a.id]?.volume ?? '0')).slice(
          0,
          6,
        )
      : [];
  const firstCoins = start.length ? (
    <Pane className="first" label={visits ? 'Traded most' : 'Buy your first coin'}>
      <Title more={<span className="dim">24h</span>}>{visits ? 'Traded most' : 'Buy your first coin'}</Title>
      {start.map((a) => (
        <First key={a.id} id={a.id} name={a.name ?? a.symbol} symbol={a.symbol} main={a.main} />
      ))}
    </Pane>
  ) : null;
  return (
    <div ref={page} className={reading ? 'home ft-reading' : 'home'} data-projecting={!!scenario || undefined}>
      {scenario ? (
        <header className="top">
          <PriceNotice />
        </header>
      ) : reading ? (
        <reading.parts.Around>
          <Top plug={reading.original} visitor={stranger} />
        </reading.parts.Around>
      ) : (
        <Top plug={plug} visitor={stranger} />
      )}
      {visits && !scenario ? (
        <>
          {recorded.first ? <Offer ten={recorded.ten} own={() => toOwnTrades(plug, first.back, true)} /> : null}
          {first.copy && first.imports ? (
            <Pane label="Your own account" className="ft-entry">
              <Welcome first={first} phone named={!recorded.first} beside={null} />
            </Pane>
          ) : (
            <Pane label="Where to begin" className="ft-begin">
              <TwoDoors phone first={first} go={open} />
            </Pane>
          )}
          <Today covered={covered} />
        </>
      ) : reading ? (
        <>
          <reading.parts.ReadLine phone />
          {!oneLineMode ? (
            <Pane label="Account status">
              <reading.parts.Finding phone />
            </Pane>
          ) : null}
        </>
      ) : first.visible && !scenario ? (
        <>
          <PhoneAsks />
          <Pane label="Your trades" className="ft-entry">
            <Welcome first={first} phone />
          </Pane>
          <Pane label="Your money">
            <Balance />
          </Pane>
        </>
      ) : isNew && !scenario ? (
        <>
          <TotalAlone />
          <Pane label="Where to begin" className="ft-begin">
            <TwoDoors phone first={first} go={open} />
          </Pane>
          <Presses />
          <PhoneAsks />
        </>
      ) : (
        <>
          <Scrub />
          {!first.previewing ? <Presses /> : null}
          <PhoneAsks />
        </>
      )}
      {!reading && !shut && <SpreadRows plug={plug} />}
      {/* Above everything else, also while a sentence stands under it or was put off. */}
      {oneLineMode && standing.length ? <Needs all={standing} trades={trades.length > 0} /> : null}
      {oneLineMode && phoneOneLine ? (
        <OneLinePhoneNeed
          line={phoneOneLine}
          onLater={(line) => {
            setLaterId(line.id);
            putOff(line);
          }}
        />
      ) : room ? (
        others ? (
          <Needs all={more} trades={trades.length > 0} />
        ) : (
          <LineRoom trades={trades.length > 0} calm={calm} beside={standing.length > 0} letGo={letGo} />
        )
      ) : null}
      {trades.length || fresh || (expected && !visits) ? (
        <Pane
          className="trades"
          label={notSent ? AFTER_ORDER : 'Open positions'}
          style={{ '--ln': `${wideOf(plug, last?.all ?? positions ?? trades)}px` } as CSSProperties}
        >
          <Title
            more={
              last ? (
                <span className="dim">{last.from}</span>
              ) : notSent ? null : (
                <>
                  <span className="dim">before fees</span> <Sum />
                </>
              )
            }
          >
            {notSent ? AFTER_ORDER : 'Open positions'}
          </Title>
          {fresh?.fresh ? <Fresh t={fresh} fresh={fresh.fresh} /> : null}
          {trades.length ? (
            !visits && !first.previewing && !oneLineMode ? (
              <div className="trade-risks">
                <TradeRisks repairs={repairs} inTrades={(rows) => <TradeRows rows={rows} />} />
              </div>
            ) : (
              <TradeRows rows={trades.map((trade) => ({ trade, needs: false, priced: false, detail: null }))} />
            )
          ) : last && !fresh ? (
            last.all.map((p) => <LastTrade key={p.market} p={p} />)
          ) : expected && !fresh ? (
            <p className="words">Loading positions…</p>
          ) : null}
          {!reading && !scenario && trades.length ? <ToEntry review={(draft) => open({ k: 'sure', draft })} /> : null}
          {!reading && !scenario && (trades.length || fresh) ? (
            <AllEnds close={(draft) => open({ k: 'sure', draft })} leave={() => open({ k: 'leave' })} />
          ) : null}
          <Holds name="open-trades-phone" waits={!!expected || unsure} />
        </Pane>
      ) : null}
      {!visits && !reading?.snapshot && !first.previewing ? (
        <>
          {need.length ? [asks, ended] : [ended, asks]}
          <Received />
        </>
      ) : null}
      {noTrades ? (
        <Pane label="Open positions">
          <Title>Open positions</Title>
          <p className="words">
            {unconnected
              ? 'Positions unavailable. Connect this wallet for trading.'
              : 'Positions can’t be read right now. They may still be open.'}
          </p>
        </Pane>
      ) : null}
      {!reading?.snapshot && !first.previewing && holdings?.length ? <While quiet={!coins.length && !trades.length} /> : null}
      {reading && oneLineMode ? (
        <Pane className="ft-ways" label="This account">
          <reading.parts.CostliestTenMinutes />
          <reading.parts.Tonight />
        </Pane>
      ) : null}
      {visits || first.previewing || reading || first.visible || isNew ? null : firstCoins}
      {noCoins ? (
        <Pane label={holdingsTitle}>
          <Title>{holdingsTitle}</Title>
          <Why what={holdingsTitle} of={[plug.holdings]} />
        </Pane>
      ) : null}
      {holdings?.length ? (
        <Pane className="coins" label={holdingsTitle}>
          <Title
            to={reading?.snapshot ? undefined : { k: 'worth' }}
            more={
              again ? (
                <span className="dim">Reading the newest…</span>
              ) : listedThen ? (
                <span className="dim">{listedThen}</span>
              ) : coins.length ? (
                <span className="dim">{coins.length === 1 ? 'one coin and dollars' : `${coins.length} coins and dollars`}</span>
              ) : null
            }
          >
            {holdingsTitle}
          </Title>
          <Tube />
          {(all || scenario ? coins : coins.slice(0, FIRST)).map((h) => (
            <Have key={h.asset} asset={h.asset} where={null} name={h.name ?? h.asset} />
          ))}
          {!scenario && coins.length > FIRST ? (
            <Others of={coins.slice(FIRST).map((h) => [h.asset, h.name ?? h.asset] as const)} open={all} turn={() => show(!all)} />
          ) : null}
          {dollars.map((h) =>
            'name' in h ? (
              <Line key={h.name} className="thin" to={placePage(h.where)} face={<Face of="USDC" />} name={h.name} b={cash(h.value)} />
            ) : (
              <Have key={'USDC' + h.where} asset="USDC" where={h.where} name={PLACE[h.where]} />
            ),
          )}
          {reading?.snapshot ? null : <Beside press={() => open({ k: 'money' })} />}
        </Pane>
      ) : null}
      {visits || reading || first.previewing ? null : <Doors />}
      <Watch mine={mine} />
      {visits ? firstCoins : null}
      {recorded.again && recorded.ten ? <Again ten={recorded.ten} /> : null}
      {next.length ? (
        <Pane className="coming" label="Upcoming">
          <Title to={{ k: 'next' }} more={<span className="dim">{last?.from ?? 'Change from now'}</span>}>
            Upcoming
          </Title>
          {next.slice(0, 7).map((x) => (
            <Line
              key={x.id}
              className={`thin${x.until ? ' timed' : ''}`}
              to={x.page}
              face={x.face}
              name={
                <>
                  {x.name}
                  {x.at && x.market ? (
                    <em>
                      <WaitsAt market={x.market} at={x.at} unread={numberWords(Number(x.at), { maximumFractionDigits: 6 })} />
                    </em>
                  ) : null}
                </>
              }
              mid={<Brings x={x} className="lm" />}
              b={x.late ? 'late' : x.until ? <Left to={x.until} /> : x.market && x.at ? <Away id={x.market} to={x.at} /> : ''}
            />
          ))}
        </Pane>
      ) : null}
      <div className="home-end" />
    </div>
  );
}

function Top({ plug, visitor }: { plug: Plug; visitor: boolean }): JSX.Element {
  // Top only displays quote connection/staleness state — avoid re-rendering the header on every 200-market price tick.
  const p = usePricesOf(plug.quotes, useUnsure(plug)),
    who = useKnown(plug.who),
    open = useOpens(),
    house = useContext(HouseIs);
  return (
    <header className="top">
      <span className="brand">
        <Mark />
      </span>
      <span className={`feed ${p.live ? 'live' : p.quiet ? '' : 'warn'}`}>
        <i />
        {p.live ? 'Live' : p.say}
      </span>
      <Feedback />
      {visitor ? (
        <button
          type="button"
          className="to-door"
          onClick={() =>
            who?.next
              ? void who.next.start()
              : house.leave
                ? house.leave({ room: 'door' })
                : open(
                    {
                      k: 'told',
                      words: 'You’re browsing. Nothing here is real. Sign in from the app itself.',
                      good: true,
                    },
                    -1,
                  )
          }
        >
          Sign in
        </button>
      ) : (
        <Me
          name={who?.name ?? null}
          known={!!who}
          leave={house.leave}
          out={house.out}
          account={plug.person ? () => open({ k: 'account' }, -1) : null}
        />
      )}
    </header>
  );
}
/** `people`: they have a pane of their own on the same page. */
export function Presses({ people = false }: { people?: boolean }): JSX.Element {
  const open = useOpens(),
    plug = usePlug();
  useKnown(plug.money?.ways);
  const pay = usePay(),
    room = usePayRoom();
  return (
    <Pane as="div" className="presses" label="Your money" r={9} edge={12} lift={10}>
      {PRESSES.filter(([, , p]) => leads(plug, p) && !(people && p.k === 'people'))
        .map((one) => (one[2].k === 'people' && pay ? PAY : one))
        .map(([w, s, p]) => (
          <button key={w} type="button" onClick={() => (p.k === 'pay' && room ? room() : open(p, -1))}>
            <Sign of={s} />
            <span>{w}</span>
          </button>
        ))}
    </Pane>
  );
}

const NeedLine = ({ n }: { n: Need }): JSX.Element => {
  const plug = usePlug();
  return (
    <Line
      className="need"
      {...(n.press ? { press: n.press } : { to: pressOf(plug, n) })}
      face={n.market ? <Face of={baseOf(plug, n.market)} share={isShare(plug, n.market)} /> : <Sign of="between" />}
      name={n.words}
      sub={<Cost need={n} />}
      mid={<em className="press">{n.act}</em>}
    />
  );
};
/** Late answers that ask for nothing: quiet, and apart from what does. */
function Received(): JSX.Element | null {
  const all = received(usePlug());
  return all.length ? (
    <Pane className="needs calm" label="Orders received">
      <Title>{all.length === 1 ? 'An order was received' : `${all.length} orders were received`}</Title>
      {all.map((n) => (
        <NeedLine key={n.id} n={n} />
      ))}
    </Pane>
  ) : null;
}
/** The place of the one sentence, as high as it, until it is there. `beside`: an unanswered order or a transfer that waits stands over it, and then nothing calm may be said under that. */
function LineRoom({ beside, letGo, ...of }: { trades: boolean; calm: boolean; beside: boolean; letGo(): void }): JSX.Element | null {
  const { title, words, read, speaks, press } = useRoomCard(usePlug(), of);
  useLookedAway(read && of.calm && !speaks, letGo);
  if (read && beside) return null;
  return (
    <Pane className="needs calm one-line-pane" label="Account status">
      <Title to={read ? { k: 'next' } : undefined}>{title}</Title>
      <StatusWords words={words} press={press} />
    </Pane>
  );
}
/**
 * Nothing came into the kept place, and under a finger it may not go. So it goes as soon as nobody looks: a sheet lies over Home, they are in another room or
 * in another app. `may`: nothing in it has to be read.
 */
function useLookedAway(may: boolean, go: () => void): void {
  const covered = useContext(BehindSheet),
    now = useRef(may);
  useLayoutEffect(() => {
    now.current = may;
    if (may && (covered || document.hidden)) go();
  }, [may, covered, go]);
  useLayoutEffect(() => {
    const away = (): void => {
      if (now.current && document.hidden) go();
    };
    document.addEventListener('visibilitychange', away);
    return () => {
      document.removeEventListener('visibilitychange', away);
      // Another room: Home stays, out of sight.
      if (now.current) go();
    };
  }, [go]);
}
/** What the card says, and the stop a trade lacks as its one button. */
function StatusWords({ words, press }: { words: string; press: SetStop | null }): JSX.Element {
  const open = useOpens();
  if (!press) return <p className="words">{words}</p>;
  return (
    <div className="one-line-body">
      <p className="one-line-copy">{words}</p>
      <button type="button" className="press one-line-cta" onClick={() => open(press.page)}>
        {press.act}
      </button>
    </div>
  );
}
/** One quiet line where nothing needs them, as high while that is still being read, so that nothing under it moves. What they have to read keeps its card. */
function Quiet(of: { trades: boolean; calm: boolean }): JSX.Element {
  const { title, words, read, speaks, press } = useRoomCard(usePlug(), of),
    open = useOpens();
  if (speaks)
    return (
      <Pane className={press ? 'needs calm one-line-pane' : 'needs calm'} label="Account status">
        <Title to={read ? { k: 'next' } : undefined}>{title}</Title>
        <StatusWords words={words} press={press} />
      </Pane>
    );
  return (
    <div className="quiet-row">
      <button type="button" className="quiet-line" onClick={() => open({ k: 'next' }, -1)}>
        {read ? title : words}
        <svg viewBox="0 0 16 16" aria-hidden>
          <path d="M6 3.500 10.500 8 6 12.500" />
        </svg>
      </button>
      {press ? (
        <button type="button" className="quiet-act" onClick={() => open(press.page)}>
          {press.act}
        </button>
      ) : null}
    </div>
  );
}
function CalmLeaving({ walk, safe }: { walk: Walk | null; safe: SafeNote }): JSX.Element {
  const plug = usePlug(),
    leaving = useKnown(plug.leaving),
    asked = useAsked(plug);
  return (
    <p className="words">
      {safe.words + ((leaving && staysWords(leaving, walk)) ?? pendingNote(!!plug.money, asked)) + aloneBut(walk) + aheadOf(walk)}
    </p>
  );
}
function OneLinePhoneNeed({ line, onLater }: { line: OneLine; onLater: (line: OneLine) => void }): JSX.Element {
  const plug = usePlug();
  const { leave } = useContext(HouseIs);
  const open = useOpens();
  const [chosen, setLimit] = useState<{ most: Dec; hard: true; from?: 'tomorrow' } | null>(null);
  // What was chosen stands only for as long as the line still offers it: with another worth of the account it offers another one.
  const offered = isOpen(line.press) && line.press.open === 'day-limit' ? line.press : null;
  const limit = chosen && offered?.most === chosen.most && offered.from === chosen.from ? chosen : null;
  const confirmMost = limit?.most ?? null;
  const begins = limit?.from ? ` from ${line.until === null ? 'tomorrow' : opensAt(line.until, Date.now())}` : '';
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const page = pageForLine(plug, line);
  const before = limit && plug.rest?.before ? plug.rest.before({ do: 'rule', dayLoss: limit }) : null;

  const onPress = (): void => {
    if (!line.press || (isOpen(line.press) && line.press.open === 'dismiss')) {
      plug.lines?.dismiss(line);
      return;
    }
    if (isOpen(line.press) && line.press.open === 'day-limit' && line.press.most) {
      const { most, from } = line.press;
      setNote(null);
      setLimit({ most, hard: true, ...(from ? { from } : {}) });
    }
  };

  const confirmLimit = async (): Promise<void> => {
    if (!limit || !plug.rest?.do || busy) return;
    setBusy(true);
    try {
      const answer = await plug.rest.do({ do: 'rule', dayLoss: limit });
      if (answer.result === 'done') {
        setLimit(null);
        plug.lines?.dismiss(line);
      } else {
        setNote('words' in answer ? answer.words : 'Could not save the limit right now.');
      }
    } finally {
      setBusy(false);
    }
  };

  const act = (): void => {
    if (page) {
      open(page);
      return;
    }
    const room = roomForLine(line);
    if (room) leave?.(room);
    else onPress();
  };

  const told = isTold(line),
    title = told ? toldTitle(line) : 'Needs you';
  return (
    <Pane className={told ? 'needs one-line-pane' : 'needs warm one-line-pane'} needs={!told} label={title}>
      <Title
        more={
          urgencyOf(line) !== 'forced' && line.press !== null && !told && !confirmMost ? (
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
      {confirmMost ? (
        <>
          <p className="words">
            {before?.refused ?? before?.takes.join(' ') ?? `Set a daily loss limit of $${confirmMost}${begins}. Closing always works.`}
          </p>
          {note ? <p className="words">{note}</p> : null}
          {!before?.refused ? (
            <Line
              className="need"
              press={() => void confirmLimit()}
              face={<Sign of="between" />}
              name={busy ? 'Saving limit…' : `Confirm $${confirmMost} daily limit${begins}`}
              mid={<em className="press">Confirm</em>}
            />
          ) : null}
          <Line className="need" press={() => setLimit(null)} name="Cancel" />
        </>
      ) : (
        <div className="one-line-body">
          <p className="one-line-copy">{line.words}</p>
          {line.button ? (
            <button type="button" className="press one-line-cta" onClick={act}>
              {line.button}
            </button>
          ) : null}
        </div>
      )}
    </Pane>
  );
}
/** Amber glass: the only warm thing here. One press repairs each, and the first is the one bright press of the page. */
function Needs({ all, trades }: { all: readonly Need[]; trades: boolean }): JSX.Element | null {
  const plug = usePlug(),
    todo = known(plug.daily?.todo.read())?.filter((t) => t.state === 'open') ?? [],
    who = useKnown(plug.who),
    unread = useWhy('Your account', plug.positions, plug.holdings, plug.dangers),
    unsure = useUnconfirmed(plug, trades),
    why = unread ?? unsure,
    walk = useAlone(plug, trades && !all.length && !why && !!who?.next?.wallet),
    safe = useSafeNote(plug),
    asked = useAsked(plug);
  if (all.length)
    return (
      <Pane className="needs warm" needs label="Needs you">
        <Title more={all.some((n) => n.cost) ? <span className="dim">could cost</span> : null}>
          {all.length === 1 ? '1 item to review' : `${all.length} items to review`}
        </Title>
        {all.map((n) => (
          <NeedLine key={n.id} n={n} />
        ))}
      </Pane>
    );
  // What an order needs besides the wallet is asked in its review.
  const signIn = who?.next?.wallet ? (
    <Line
      className="need"
      press={() => void who.next!.start()}
      face={<Sign of="person" />}
      name={who.next.words}
      mid={<em className="press">Go on</em>}
    />
  ) : null;
  if (why && (!who?.next || trades || !todo.length || /^Reading|right now\.$/.test(why)))
    return (
      <Pane className="needs" label="Your account">
        <Title>Your account</Title>
        <p className="words">
          {why}
          {why.endsWith('right now.') ? ' Until then, we can’t say whether something needs you.' : ''}
        </p>
        {signIn}
      </Pane>
    );
  if ((trades || !todo.length) && !signIn) return <Quiet trades={trades} calm />;
  if (trades || !todo.length)
    return (
      <Pane className="needs calm" label="Account status">
        <Title to={{ k: 'next' }}>{aloneTitle(trades, walk, safe, asked)}</Title>
        <CalmLeaving walk={walk} safe={safe} />
        {signIn}
      </Pane>
    );
  return (
    <Pane className="needs calm" label="Where to begin">
      <Title>Where to begin</Title>
      {signIn}
      {todo.map((t) => (
        <Line
          key={t.id}
          to={
            t.id === 'money'
              ? { k: 'add' }
              : t.id === 'trade'
                ? FIRST_TRADE
                : t.id === 'alert'
                  ? { k: 'alert', id: 'BTC', market: 'BTC-PERP' }
                  : { k: 'coin', id: 'BTC' }
          }
          face={<Sign of="go" />}
          name={t.title}
          sub={t.words}
        />
      ))}
    </Pane>
  );
}
/** The price moves, and with it the figure and the move it stands for. */
const Cost = ({ need }: { need: Need }): JSX.Element => {
  const plug = usePlug();
  useLive(plug.dangers);
  return <>{costOf(needs(plug).find((n) => n.id === need.id) ?? need)}</>;
};

/** For drawing only: what everything is made of, the largest first, as coloured liquid in one glass tube. */
export const Tube = memo(function Tube(): JSX.Element {
  useLook();
  const parts = useShares(),
    all = parts.every((x) => x.tenths !== null) ? parts : [];
  return (
    <div className="tube" aria-hidden>
      {all.map((x) => (
        <i
          key={x.id}
          style={{ '--v': Number(x.tenths) / 1000, '--gaps': `${(all.length - 1) * 2}px`, '--of': shadeOf(x.id, all) } as CSSProperties}
        />
      ))}
    </div>
  );
});

const Have = memo(function Have({ asset, where, name }: { asset: string; where: Holding['where'] | null; name: string }): JSX.Element {
  const reading = useReading();
  const plug = usePlug(),
    lies = (x: Holding): boolean => !x.aside && x.asset === asset && (!where || x.where === where) && !(asset === 'USDC' && x.onItsWay),
    all = (
      useSaid(seenOf(plug).holdings, (l) =>
        l
          .filter(lies)
          .map((x) => [x.where, x.amount, cash(liesThere(x)), cash(x.day), pct(x.change24h)].join('|'))
          .join(),
      ) ?? []
    ).filter(lies),
    h = all[0],
    usd = asset === 'USDC',
    it = known(plug.daily?.asset(asset).read()),
    market = useMarket(it?.own ?? it?.main),
    id = it?.id ?? asset,
    path = useKnown(plug.daily?.paths?.('1D'))?.[id];
  const worth = all.length && all.every((x) => x.value) ? all.map((x) => liesThere(x)!).reduce((a, b) => add(a, b)) : null,
    day = all.length && all.every((x) => x.day) ? all.map((x) => x.day!).reduce((a, b) => add(a, b)) : null;
  const scenario = useScenario(),
    projected = scenario?.result?.coins.get(asset);
  const coin = useWould((t) => (usd ? null : t.coins.get(asset))),
    more = useWould((t) => (usd ? t.cash.get(where!) : null)),
    would = !!coin || !!more,
    had = !usd && all.length ? all.map((x) => x.amount).reduce((a, b) => add(a, b)) : null;
  const line = (
    <Line
      to={!usd ? { k: 'coin', id: asset } : reading?.snapshot ? null : placePage(where!)}
      className={`${usd ? 'thin' : 'have'}${would ? ' would' : ''}`}
      face={<Face of={asset} />}
      name={name}
      sub={
        scenario && !usd ? (
          projected ? (
            many(projected.amount, 5) + ' ' + asset
          ) : (
            '–'
          )
        ) : had ? (
          coin ? (
            <>
              <i className="was">{many(had, 5)}</i> {many(coin.amount, 5)} {asset}
            </>
          ) : (
            `${many(had)} ${asset}`
          )
        ) : (
          ''
        )
      }
      mid={
        usd ? null : scenario ? (
          <span className="price-each">{priced(market, projected?.price)}</span>
        ) : (
          <Small path={path} hand={still} tone={h?.change24h ? (tone(h.change24h, 4) as 'up') : ''} />
        )
      }
      b={
        scenario ? (
          usd ? (
            cashThere(scenario, where!, worth, h?.borrowed?.cents)
          ) : (
            cash(projected?.value)
          )
        ) : coin ? (
          cash(coin.value)
        ) : more && worth ? (
          <>
            <i className="was">{cash(worth)}</i> {cash(add(worth, more))}
          </>
        ) : (
          <At of={(t) => (usd ? money(t.cash(where!)) : coinWas(t, asset))}>{worth ? cash(worth) : '–'}</At>
        )
      }
      d={
        usd ? (
          ''
        ) : scenario ? (
          <span className={tone(projected?.change)}>{cash(projected?.change, true)}</span>
        ) : (
          <At of={(t) => went(t, asset)}>
            {day ? <span className={tone(day)}>{trim(day, true)}</span> : null}
            {h?.change24h ? <span className={tone(h.change24h, 4)}>{pct(h.change24h)}</span> : null}
          </At>
        )
      }
    />
  );
  // Only what the engine can really do with it: a coin in the wallet is sold there only where it sells from the wallet.
  // And nothing is sold or sent from what stood here at the last visit.
  return usd || reading?.snapshot || scenario || !('value' in plug.holdings.read()) ? (
    line
  ) : (
    <Swipe
      acts={[
        ['Buy', { k: 'swap', id: asset, way: 'buy' }],
        ...(it && sells(plug, it, all) ? [['Sell', { k: 'sell', id: asset }] as const] : []),
        ...(sendable(plug).includes(asset) ? [['Send', { k: 'people', asset }] as const] : []),
      ]}
    >
      {line}
    </Swipe>
  );
});

/** What else can be done here, each with what it does. What goes on already stands first, and brighter. */
function Doors(): JSX.Element | null {
  const plug = usePlug(),
    open = useOpens(),
    opens = useCallback((p: Page) => open(p, -1), [open]),
    all = useDoors(plug, opens);
  return all.length ? (
    <Pane className="doors-card" label={DOORS_TITLE}>
      <Title>{DOORS_TITLE}</Title>
      {all.map((one) => (
        <Line
          key={one.name}
          className={`also-can${one.on ? ' goes' : ''}`}
          press={one.go}
          face={<Sign of={one.sign} />}
          name={one.name}
          sub={one.tells}
        />
      ))}
    </Pane>
  ) : null;
}

/** The small ones together, in one line: what they are worth and what the day did to them. A touch lays them out, another folds them again. */
const FIRST = 6;
function Others({ of, open, turn }: { of: readonly (readonly [string, string])[]; open: boolean; turn(): void }): JSX.Element {
  const plug = usePlug(),
    mine = (
      useSaid(seenOf(plug).holdings, (l) =>
        l
          .filter((h) => !h.aside && of.some(([a]) => a === h.asset))
          .map((h) => h.asset + cash(inCents(h)) + cash(h.day))
          .join(),
      ) ?? []
    ).filter((h) => !h.aside && of.some(([a]) => a === h.asset)),
    sum = (of: (h: Holding) => Dec | null | undefined): Dec | null =>
      mine.length && mine.every(of) ? mine.map((h) => of(h)!).reduce((a, b) => add(a, b)) : null,
    worth = sum(inCents),
    did = sum((h) => h.day);
  return (
    <Line
      className="have others"
      press={turn}
      face={
        open ? (
          <Sign of="shut" />
        ) : (
          <span className="pile">
            {of.slice(0, 3).map(([a]) => (
              <Face key={a} of={a} />
            ))}
          </span>
        )
      }
      name={open ? 'Show fewer' : `${of.length} more ${of.length === 1 ? 'coin' : 'coins'}`}
      sub={open ? '' : fit(of.map(([, n]) => n))}
      {...(open ? {} : { b: worth ? cash(worth) : '–', d: did ? <span className={tone(did)}>{cash(did, true)}</span> : '' })}
    />
  );
}

/** A long list stops after the eight largest trades. The others are one line with what they make together, and a touch lays them out. */
const MOST = 8;

function TradeRows({ rows }: { rows: readonly RiskInTrade[] }) {
  const [every, showEvery] = useState(false);
  const reading = useReading();
  const copiedAt = useCopiedAt();
  // Start with what they opened on a copy themselves, then with the largest loss. A live price tick must never move a row during a swipe.
  const ids = useKept(
    [
      rows
        .map(({ trade, priced }) => [trade.market, trade.size, trade.side, priced, openedHere(trade, copiedAt)].join(':'))
        .sort()
        .join(),
      reading?.percent,
    ],
    () =>
      ownFirst(
        rows.map(({ trade }) => trade),
        copiedAt,
      ).map((trade) => trade.market),
  );
  const byId = new Map(rows.map((row) => [row.trade.market, row]));
  const own = new Set(rows.flatMap(({ trade }) => (openedHere(trade, copiedAt) ? [trade.market] : [])));
  const scenario = useScenario();
  const rest = !scenario && ids.length > MOST + 1 ? ids.slice(MOST).filter((id) => !byId.get(id)?.needs) : [];
  return (
    <>
      {ids.map((id, i) => {
        if (!every && rest.includes(id)) return null;
        const detail = byId.get(id)?.detail,
          // Two quiet headings, only while both kinds stand here: a row has no room for a word of its own.
          group = !i && own.has(id) ? 'Opened by you' : i && own.has(ids[i - 1]!) && !own.has(id) ? 'Came with the copy' : null;
        return (
          <Fragment key={id}>
            {group ? <p className="ft-group">{group}</p> : null}
            {detail ? (
              <div className="risk-position">
                <Trade id={id} />
                {detail}
              </div>
            ) : (
              <Trade id={id} />
            )}
          </Fragment>
        );
      })}
      {rest.length ? <Rest of={rest} open={every} turn={() => showEvery(!every)} /> : null}
    </>
  );
}
function Rest({ of, open, turn }: { of: readonly MarketId[]; open: boolean; turn(): void }): JSX.Element {
  const plug = usePlug(),
    mine = (
      useSaid(plug.positions, (l) =>
        l
          .filter((p) => of.includes(p.market))
          .map((p) => p.market + cash(madeInCents(p)))
          .join(),
      ) ?? []
    ).filter((p) => of.includes(p.market)),
    made = mine.length ? mine.map(madeInCents).reduce((a, b) => add(a, b)) : null;
  return (
    <Line
      className="have others"
      press={turn}
      face={
        open ? (
          <Sign of="shut" />
        ) : (
          <span className="pile">
            {of.slice(0, 3).map((m) => (
              <Face key={m} of={baseOf(plug, m)} share={isShare(plug, m)} />
            ))}
          </span>
        )
      }
      name={open ? 'Show fewer' : `${of.length} more ${of.length === 1 ? 'trade' : 'trades'}`}
      sub={open ? '' : fit(of.map((m) => baseOf(plug, m)))}
      {...(open ? {} : { b: made ? <span className={tone(made)}>{trim(made, true)}</span> : '–', d: 'together' })}
    />
  );
}

function Sum(): JSX.Element {
  const scenario = useScenario();
  const reading = useReading();
  const plug = usePlug(),
    a = useSaid(plug.account, (x) => x.openProfit ?? '');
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
          (known(plug.positions.read()) ?? []).reduce<number | null>((n, p) => {
            const v = t.trade(p.market).made;
            return v === null ? n : (n ?? 0) + v;
          }, null),
          true,
        )
      }
    >
      {a ? <span className={tone(a.openProfit)}>{cash(a.openProfit, true)}</span> : null}
    </At>
  );
}
/** One of the last visit (`useLastTrades`). It opens its coin and does nothing else. */
function LastTrade({ p }: { p: Position }): JSX.Element {
  const plug = usePlug(),
    b = baseOf(plug, p.market);
  return (
    <Line
      to={coinOf(plug, p.market)}
      className="trade"
      face={<Face of={b} share={isShare(plug, p.market)} />}
      name={
        <>
          {b}
          <em>{p.leverage}×</em>
        </>
      }
      sub={
        <>
          <span className={p.side}>{p.side === 'long' ? 'Long' : 'Short'}</span> {worthSaid(p.value)}
        </>
      }
      mid={<span className="track" />}
      b={<span className={tone(madeInCents(p))}>{trim(madeInCents(p), true)}</span>}
      d={p.share ? <span className={tone(p.share, 3)}>{pct(p.share, 1)}</span> : ''}
    />
  );
}
const Trade = memo(function Trade({ id }: { id: MarketId }): JSX.Element {
  const reading = useReading(),
    scenario = useScenario(),
    projected = scenario ? scenario.result?.ends.get(id) : reading?.projected(id);
  const plug = usePlug(),
    p = useSaid(plug.positions, (l) =>
      l
        .filter((x) => x.market === id)
        .map((x) =>
          [
            x.side,
            x.leverage,
            x.size,
            cash(x.value),
            cash(madeInCents(x)),
            pct(x.share, 1),
            x.stop?.trigger ?? '',
            x.stop?.covers ?? '',
            x.fired ? 'fired' : (x.guardsRead ?? ''),
          ].join('|'),
        )
        .join(),
    )?.find((x) => x.market === id),
    b = baseOf(plug, id),
    then = useWould((t) => t.trades.get(id));
  if (!scenario && !reading && then && p) return <Then id={id} t={then} was={p.value} lever={p.leverage} />;
  const line = (
    <Line
      {...(reading ? { press: () => reading.choose(id), chosen: reading.focus?.market === id } : { to: coinOf(plug, id) })}
      className={
        'trade' +
        (p && (p.guardsRead === 'unknown' || p.guardsRead === 'old') ? ' unread' : '') +
        (reading?.focus?.market === id ? ' ft-chosen' : '')
      }
      face={<Face of={b} share={isShare(plug, id)} />}
      name={
        <>
          {b}
          {p ? <em>{p.leverage}×</em> : null}
        </>
      }
      sub={
        p ? (
          <>
            <span className={p.side}>{p.side === 'long' ? 'Long' : 'Short'}</span>{' '}
            {scenario ? priced(marketsBy(plug).get(id) ?? null, projected?.price) : worthSaid(p.value)}
          </>
        ) : (
          ''
        )
      }
      mid={<Track id={id} projected={projected?.price} />}
      b={
        <At of={(t) => tradeMade(t, id)}>
          {projected ? (
            <span className={tone(projected.profit)}>{cash(projected.profit, true)}</span>
          ) : scenario ? (
            '–'
          ) : p ? (
            <span className={tone(madeInCents(p))}>{trim(madeInCents(p), true)}</span>
          ) : (
            '–'
          )}
        </At>
      }
      d={
        <At of={(t) => tradeShare(t, id)}>
          {scenario ? (
            projected ? (
              exitWord(projected.ends, p?.side)
            ) : (
              'Unknown'
            )
          ) : projected ? (
            projected.ends ? (
              metNoun(projected.ends, p?.side)
            ) : (
              'projected'
            )
          ) : p?.share ? (
            <span className={tone(p.share, 3)}>{pct(p.share, 1)}</span>
          ) : (
            ''
          )}
        </At>
      }
    />
  );
  if (!p || reading?.snapshot) return line;
  return (
    <Swipe
      acts={[
        [
          p.stop ? stopCap(p.side) : stopAction(false, p.side),
          { k: 'exit', id: idOf(plug, id), market: id, what: 'stop' },
          isWithout(p) || isWeak(p) ? 'warn' : '',
        ],
        ['Half', { k: 'sure', draft: { do: 'close', market: id, share: '0.5', kind: 'market' } }],
        ['Close', { k: 'sure', draft: { do: 'close', market: id, share: '1', kind: 'market' } }, 'red'],
      ]}
    >
      {line}
    </Swipe>
  );
});
/** The same trade as it would stand after the sentence that is being typed. Nothing of it was sent. */
function Then({ id, t, was, lever }: { id: MarketId; t: TradeThen; was: Dec | null; lever: Dec | null }): JSX.Element {
  const plug = usePlug(),
    b = baseOf(plug, id),
    gone = isZero(t.size);
  return (
    <Line
      className="trade would"
      face={<Face of={b} share={isShare(plug, id)} />}
      name={
        <>
          {b}
          {lever ? <em>{lever}×</em> : null}
        </>
      }
      sub={<span className={t.side}>{t.side === 'long' ? 'Long' : 'Short'}</span>}
      mid={gone ? <span className="gone">closed</span> : <Track id={id} would={t} />}
      b={gone ? '$0' : whole(t.value)}
      d={
        t.brings ? <span className={tone(t.brings)}>{cash(t.brings, true)}</span> : was ? <i className="was">{whole(was)}</i> : 'worth then'
      }
    />
  );
}
/** A trade that isn't there yet takes its place among the others while it is typed. */
const Fresh = ({ t, fresh }: { t: TradeThen; fresh: NonNullable<TradeThen['fresh']> }): JSX.Element => (
  <Then id={fresh.market} t={t} was={null} lever={useFreshLeverage(fresh)} />
);
/** Over the one trade of an order that is only typed: "Open positions" would say that it is theirs already. */
const AFTER_ORDER = 'Positions after this order';
const useFresh = (): TradeThen | null => useWould((x) => [...x.trades.values()].find((y) => y.fresh) ?? null);
const First = ({ id, name, symbol, main }: { id: string; name: string; symbol: string; main: MarketId }): JSX.Element => {
  const path = useKnown(usePlug().daily?.paths?.('1D'))?.[id],
    ink = useSinceTone(main);
  return (
    <Line
      to={{ k: 'coin', id }}
      className="have"
      face={<Face of={symbol} />}
      name={name}
      sub={symbol}
      mid={<Small path={path} hand={still} tone={ink} />}
      b={<Price id={main} />}
      d={<Moved id={main} />}
    />
  );
};

/** What the world does, and what they follow without owning it: six small windows. */
function Watch({ mine }: { mine: ReadonlySet<string> }): JSX.Element {
  const plug = usePlug(),
    why = useWhy('The markets', plug.daily?.assets);
  useLive(plug.watchlist);
  const reading = useReading();
  const ids = [
    ...new Set([
      ...(reading ? [...mine] : []),
      ...someRead(plug.watchlist.read()).map((m) => idOf(plug, m)),
      'SP500',
      'XYZ100',
      'GOLD',
      'CL',
      'TSLA',
      'AAPL',
      'ZEC',
    ]),
  ]
    .filter((id) => !!reading || !mine.has(id))
    .slice(0, 6);
  if (why)
    return (
      <Pane label="Markets">
        <Title to={{ k: 'markets' }}>Markets</Title>
        <p className="words">{why}</p>
      </Pane>
    );
  return (
    <section className="tiles" aria-label="The world">
      {ids.map((id) => (
        <Tile key={id} id={id} />
      ))}
    </section>
  );
}
/** A thumb that passes a small chart scrolls the page or presses what it stands on, so nothing is said of a single moment here. */
export const still = (): void => {};
export const Tile = memo(function Tile({
  id,
  more,
  back = '1D',
  far = null,
}: {
  id: string;
  /** One more word under it. `day`: how far it moved in its day. */ more?: string;
  back?: Back;
  /** What it did in that time; null for the day, which moves with the price. */ far?: Dec | null;
}): JSX.Element | null {
  const plug = usePlug(),
    open = useOpens(),
    a = useKnown(plug.daily?.asset(id)),
    path = useKnown(plug.daily?.paths?.(back))?.[id],
    ink = useSinceTone(a?.main ?? '');
  if (!a) return null;
  return (
    <Pane as="button" className="tile" r={10} edge={12} lift={12} press={() => open({ k: 'coin', id }, -1)}>
      <span className="t-top">
        <Face of={a.symbol} share={a.group === 'stock'} />
        {/* In a tile a long name would lose its end, and what is left names nothing. */}
        {a.name && a.name.length > 10 ? (
          <b>
            <span aria-hidden>{calls(a).brief}</span>
            <span className="unseen">{a.name}</span>
          </b>
        ) : (
          <b>{a.name ?? a.symbol}</b>
        )}
      </span>
      <Small path={path} kind="tile" hand={still} tone={far ? (tone(far, 4) as 'up') : ink} />
      <span className="t-foot">
        <b>
          <Price id={a.main} />
        </b>
        {far === null ? <Moved id={a.main} /> : <span className={tone(far || null, 4)}>{far ? pct(far) : '–'}</span>}
      </span>
      {more ? <small>{more === 'day' ? <MovedIn id={a.main} places={1} /> : more}</small> : null}
    </Pane>
  );
});

/** One sum for the time they weren't here, and what it is made of. The lines add up to the sum; what went off by itself stands under them. `quiet`: who has no coin and no trade reads it only when there is something to say. */
export function While({ quiet }: { quiet: boolean }): JSX.Element | null {
  const plug = usePlug(),
    { from, away, came, is, checking, blank, without, last, still, of } = useSince(),
    lines = useKnown(plug.money?.activity({ from, what: 'trades' }))?.lines,
    ended = useKnown(plug.trades),
    again = useAgainSince(from, came),
    t = is ? told(is, 3) : null;
  // A sale for their loan is no trade of theirs, and comes before those.
  const sales = useSomeRead(plug.events).filter((e) => e.forLoan && e.at > from && e.at < came);
  const trading = (lines ?? known(plug.events.read()) ?? []).filter(
    (e) => e.at > from && e.at < came && e.what !== 'funding' && e.state === 'done' && e.market && !/ (opened|increased)/.test(e.words),
  );
  const did: readonly (Event | (typeof trading)[number])[] = [...sales, ...trading].slice(0, 2);
  const trades = !!is && hasTrades(plug, is, blank, did),
    sum = (v: Dec): JSX.Element => (blank ? <span className="dim">–</span> : <span className={tone(v)}>{cash(v, true)}</span>),
    moved = (v: Dec): boolean => Number(v) !== 0;
  if (quiet && !did.length && !(is && moved(is.made))) return null;
  // They stand there also when nobody can say what the day came to: that they happened is known.
  const happened = did.map((e) => (
    <Line
      key={e.id}
      className="thin"
      to={{ k: 'line', id: e.id }}
      face={
        e.market ? <Face of={baseOf(plug, e.market)} share={isShare(plug, e.market)} /> : <Face of={('forLoan' in e && e.forLoan) || ''} />
      }
      name={(e.market && (swapped(plug, e) ?? byItsStop(e, ended, baseOf(plug, e.market)))) || plain(e.words)}
      mid={<span className="lm" />}
      b={<span className="dim">{when(e.at)}</span>}
    />
  ));
  // The way back into the largest loss of that time, once ten minutes of prices have followed it.
  const lived = again ? <Line className="thin" press={again} face={<Sign of="clock" />} name={AGAIN} b="" /> : null;
  return (
    <Pane className="while" label="Since you left">
      <Title
        to={away ? { k: 'away' } : { k: 'activity' }}
        more={
          is ? (
            <>
              {last ? <span className="dim">{last} </span> : null}
              {sum(is.made)}
            </>
          ) : null
        }
      >
        {away ? `Since you left, ${long(Date.now() - from)} ago` : 'In the last 24 hours'}
      </Title>
      {!is || !t ? (
        <>
          {happened}
          {lived}
          <WhatChanged of={[plug.account, of]} />
        </>
      ) : (
        <>
          {t.each.map((x) => (
            <Line
              key={x.asset}
              className="thin"
              to={{ k: 'coin', id: x.asset }}
              face={<Face of={x.asset} />}
              name={x.name}
              mid={<span className="lm">{sum(x.made)}</span>}
              b={<span className="dim">{blank || x.share === null ? '' : pct(String(x.share), 1)}</span>}
            />
          ))}
          {t.unread.map((x) => (
            <Line
              key={x.asset}
              className="thin"
              to={{ k: 'coin', id: x.asset }}
              face={<Face of={x.asset} />}
              name={x.name}
              mid={<span className="lm" />}
              b={<span className="dim">–</span>}
            />
          ))}
          {t.more > 0 || moved(t.rest) ? (
            <Line
              className="thin"
              to={{ k: 'worth' }}
              face={<Sign of="line" />}
              name={t.unread.length ? 'All your coins' : 'Other coins'}
              mid={<span className="lm">{sum(t.rest)}</span>}
              b=""
            />
          ) : null}
          {trades ? (
            <Line className="thin" to={{ k: 'activity' }} face={<Sign of="chart" />} name="Your trades and other fees" b={sum(is.trades)} />
          ) : null}
          {happened}
          {lived}
          {without ? (
            <p className="words">{without}</p>
          ) : !t.each.length && !moved(t.rest) && !trades && !did.length ? (
            <p className="words">{still}</p>
          ) : null}
        </>
      )}
      <Holds name="while-phone" waits={!is || !lines || checking} />
    </Pane>
  );
}
