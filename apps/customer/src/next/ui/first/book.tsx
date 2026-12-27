/** Home can read one public snapshot before the copy is ready. Only the confirmed practice account can ever open a review. */
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type PointerEvent,
} from 'react';
import { against, byLoss, distanceAsked, joining, moveOf, percentAsked } from '../../base/trade-risk.ts';
import { coverOf } from '../../base/cover.ts';
import { aStop, stopCap, stopNoun } from '../../base/stop-words.ts';
import { abs, add, cmp, mul, sub, toPixel } from '../../base/dec.ts';
import { countedIn, madeInCents } from '../../base/total.ts';
import { accountWord } from '../../base/borrowed.ts';
import { coinIn, guarding, ifMoved, resting, withWaits } from '../../base/if-moved.ts';
import { still } from '../../base/known.ts';
import type { Dec, Known, Live, MarketId, Plug, Time } from '../../plug.ts';
import type { Asked, Found } from '../../plug/copy.ts';
import type { ReplayFrom, ReplayHeld, ReplayPart } from '../../plug/replay.ts';
import { askAccount, bringTheirs, FIRST, readingAs, recordedOn, THEIRS } from '../../base/recorded.ts';
import { Before } from './before.tsx';
import {
  Face,
  HouseIs,
  cash,
  hour,
  many,
  pct,
  priced,
  seenOf,
  tone,
  useKnown,
  useMarket,
  useOpen,
  usePlug,
  type House,
} from '../columns/kit.tsx';
import { baseOf, coinOf, known } from '../columns/trail.ts';
import { hadWords, useHad, useWhy } from '../columns/state.tsx';
import { Holds } from '../columns/holds.tsx';
import { useLive, useNow, usePart } from '../../base/use-live.ts';
import { isOwn } from './own.ts';
import { openedHere, ownFirst } from './opened-here.ts';
import { Opens, type Any, type Open } from '../phone/opens.ts';
import { Stop } from './risk.tsx';
import { mayStand, TryStop } from './try-stop.tsx';
import { formsOf } from '../glass/stage-ask.ts';
import { Percent } from './percent.tsx';
import { showLine, type First } from './entry.ts';
import { asOf, Scenario, PriceTotal, question, useQuestion, useScenario, exitWord } from './scenario.tsx';
import { signedUsd, dateTime } from '../replay/format.ts';
import { lostInThem, theTrades } from '../replay/receipt.ts';
import { recentReplay, watchRecentReplay } from '../replay/recent.ts';

const ANY = () => true;
/** So long the figure of a read stands without its time beside it. */
const AGO_MS = 60_000;
/** So long `live/copy` goes on asking for the past of an account, from the moment somebody sees it here. Until then nobody says that there is none. */
const PAST_MS = 80_000;
/** The copy whose own figures were on the page. A late refresh, or a walk to another room and back, must never take us back to the public snapshot. */
const confirmed = new WeakMap<Plug, number>();

export function FirstHome({ first, children, onChoose }: { first: First; children: ReactNode; onChoose?: (() => void) | undefined }) {
  const plug = usePlug();
  const state = first.now;
  const stamp = state?.at === 'copied' ? state.made.copied : null;
  const account = usePart(seenOf(plug).account, ANY),
    trades = usePart(plug.positions, ANY);
  const own = first.copied || (stamp !== null && isOwn(stamp, performance.timeOrigin, account, trades));
  const live = own || (stamp !== null && confirmed.get(plug) === stamp);
  useEffect(() => {
    if (live && stamp !== null) confirmed.set(plug, stamp);
  }, [live, stamp, plug]);
  const found = state?.at === 'read' || (state?.at === 'copied' && !live) ? state.found : null;
  const read = useMemo(() => (found ? first.copy?.view(plug, found) : null), [plug, found, first.copy]);
  const line = useContext(HouseIs).times?.line;
  const ask = useQuestion(line);
  const source = first.active ? (read ?? (live ? plug : null)) : plug;
  // The search line asks about what stands on this page, also while that is somebody else's account.
  useLayoutEffect(() => {
    if (!line) return;
    line.shows = source;
    return () => {
      line.shows = null;
    };
  }, [line, source]);
  if (!source)
    return (
      <div className="ft-first">
        <p role="status">Reading your account…</p>
        <button type="button" className="ft-link" onClick={first.leave}>
          Home
        </button>
      </div>
    );
  return (
    <Scenario plug={source} ask={ask} back={() => line?.now()}>
      {first.active ? (
        <Reading first={first} source={source} onChoose={onChoose}>
          {children}
        </Reading>
      ) : (
        children
      )}
    </Scenario>
  );
}

/**
 * What is asked: which trade, and how far its price goes. Of a borrowed account the desk asks the same (`Plug.borrowed`), so it stays there when they
 * walk from one room to the other. Of one's own it lasts as long as this page.
 */
function useAsked(source: Plug, stage: number | string) {
  const shared = source.borrowed?.asked,
    both = useKnown(shared);
  const [scenario, preview] = useState<{ stage: typeof stage; value: number } | null>(null);
  useLayoutEffect(() => () => preview(null), []);
  const [all, together] = useState(false);
  const [asset, select] = useState<string>();
  // The trade they chose stays the chosen one when the account becomes their own copy.
  const chosen = both?.market;
  useEffect(() => {
    if (chosen) select(chosen);
  }, [chosen]);
  if (!shared || !both)
    return {
      asset,
      select,
      all,
      together,
      asked: scenario?.stage === stage ? scenario.value : null,
      ask: (value: number | null) => preview(value === null ? null : { stage, value }),
    };
  const put = (part: Partial<Asked>): void => {
    const now = shared.read();
    shared.set({ ...('value' in now ? now.value : both), ...part });
  };
  return {
    asset: both.market ?? undefined,
    select: (market: string | undefined) => put({ market: market ?? null }),
    all: both.all,
    together: (yes: boolean) => put({ all: yes }),
    asked: both.move,
    ask: (move: number | null) => put({ move }),
  };
}

function useAccount(first: First, source: Plug, onChoose?: () => void) {
  const original = usePlug(),
    snapshot = original !== source;
  const positions = useKnown(source.positions),
    seenHoldings = useKnown(seenOf(source).holdings),
    // The copy's balance and its price forecast cover the same holdings.
    holdings = useMemo(() => seenHoldings && countedIn(seenHoldings), [seenHoldings]),
    account = useKnown(seenOf(source).account);
  useKnown(source.daily?.assets);
  const orders = useKnown(source.orders);
  const owned = useKnown(source.owned);
  const markets = useKnown(source.markets);
  const trades = positions ?? [],
    coins = holdings ?? [];
  const bare = trades
    .filter((p) => !p.stop && !p.fired && p.guardsRead !== 'unknown' && p.guardsRead !== 'old')
    .sort((a, b) => cmp(b.value, a.value));
  const state = first.now;
  const made = state?.at === 'copied' ? state.made : null;
  // Carry the question through sign-in, but show today's balance and trades until they move the price here.
  const stage = first.visitor ? 'visitor' : made && !snapshot ? made.copied : 'read';
  const { asset, select, all, together, asked, ask: change } = useAsked(source, stage);
  const typed = useScenario();
  const move = typed ? Number((typed.move * 100).toFixed(10)) : asked;
  // A price question supersedes any earlier one-coin scrub.
  const isTyped = !!typed;
  const clear = useEffectEvent(() => change(null));
  useLayoutEffect(() => {
    if (isTyped) clear();
  }, [isTyped]);
  const percent = percentAsked(move);
  const ranked = useMemo(
    () => byLoss(orders && account ? source.whatIf : null, positions ?? [], percent),
    [source, positions, orders, account, percent],
  );
  // Pin the trade once the account is readable. A tick may update its loss, never
  // replace the sentence or the stop somebody is editing with another trade's.
  const pinned = trades.find((p) => p.market === asset) ?? ranked[0]?.trade;
  // A question about one price is about their trade in it, and the pinned one comes back after it.
  const one = typed?.only;
  const focus = one ? trades.find((p) => one.markets.includes(p.market)) : pinned;
  const symbol = one ? one.symbol : focus ? baseOf(source, focus.market) : null;
  const every = typed ? !one : all || !focus;
  const distance = distanceAsked(move, focus);
  const empty = !!positions && !!holdings && !trades.length && !coins.some((h) => h.asset !== 'USDC');
  /** What somebody left behind: no price can move it by a cent worth reading. */
  const dust = !empty && !!positions && !trades.length && account?.everything !== undefined && cmp(account.everything, '1') < 0;
  /** Everything the sentence is worked out from. While the newest is away the last of it stays, and `late` says from when it is. */
  const there =
    (snapshot || first.copied) &&
    !!account &&
    !!positions &&
    !!holdings &&
    !!orders &&
    !coins.some((h) => h.value === null) &&
    'value' in source.holdings.read();
  const figures = source.account.read();
  const parts = [source.positions, source.holdings, seenOf(source).account, source.orders].map((s) => s.read());
  const ready = there && parts.every((s) => s.is === 'known');
  const late = there && !ready ? Math.min(...parts.flatMap((s) => (s.is === 'old' ? [s.at] : []))) : null;
  const market = pinned?.market;
  const pin = useEffectEvent((next: string | undefined) => select(next));
  useEffect(() => {
    if (ready && market !== asset) pin(market);
  }, [ready, market, asset]);
  const [editing, edit] = useState(false);
  const choose = (market: string) => {
    onChoose?.();
    select(market);
    const trade = trades.find((p) => p.market === market);
    change(trade && move !== null ? against(trade, percent) : null);
    together(false);
    edit(false);
    const node = document.querySelector('.ph .ft-finding');
    if (node) node.scrollIntoView({ block: 'center', behavior: 'instant' });
  };
  const set = (n: number) => {
    together(false);
    change(n);
  };
  const calc = useMemo(() => {
    if (!there || empty || !positions || !holdings) return null;

    const affected = every ? positions : one ? positions.filter((p) => one.markets.includes(p.market)) : focus ? [focus] : [];
    const quotes = known(source.quotes.read());
    const byId = new Map(markets?.map((m) => [m.id, m]));
    const own = withWaits(
      every ? holdings : holdings.filter((h) => h.asset === symbol),
      resting(orders ?? []),
      guarding(owned),
      (market) => {
        const coin = coinIn(byId.get(market));
        return every || coin === symbol ? coin : null;
      },
      (market) => quotes?.[market]?.mark ?? null,
    );
    const opening = every
      ? (orders ?? []).flatMap(({ market }) => {
          const mark = coinIn(byId.get(market)) || positions.some((p) => p.market === market) ? null : quotes?.[market]?.mark;
          return mark ? [{ market, mark }] : [];
        })
      : [];
    return (n: number) => ifMoved(source.whatIf, affected, own, mul(String(n), '0.01', 'half-up'), opening);
  }, [there, empty, every, positions, holdings, orders, owned, markets, focus, one, symbol, source]);
  const answer = typed ? typed.result?.answer : calc?.(distance);
  const end = focus ? answer?.ends.find((p) => p.market === focus.market) : null;
  // Keep owned coins in the balance chart and separate from the per-trade comparison.
  const held = !every && answer && cmp(answer.coins, '0') !== 0;
  const project = move !== null && move !== 0 && !!answer?.change;
  const projected = (id: string) => (project ? answer?.ends.find((p) => p.market === id) : undefined);
  const info = state?.at === 'read' ? state.found : made;
  return {
    first,
    beside: !!onChoose,
    original,
    snapshot,
    focus,
    choose,
    set,
    change,
    move,
    distance,
    answer,
    end,
    project,
    projected,
    editing,
    edit,
    every,
    together,
    calc,
    there,
    ready,
    late,
    empty,
    dust,
    account,
    /** When the prices are of that the account stands at. Null: the newest aren't here. */
    prices: figures.is === 'known' ? figures.at : null,
    /** What the figures of an account that was only read are of, while they are late. */
    aged: figures.is === 'old' ? figures.at : null,
    ranked,
    percent,
    bare,
    held,
    symbol,
    state,
    made,
    info,
    borrowed: !info?.address && !made?.past,
    /** The account that is only looked at, by somebody without one here or beside their own. Null: this is a copy, or it is about to be one. */
    theirs: state?.at === 'read' && (state.visiting || state.looks) ? state.found : null,
    /** When the account that stands here now was copied. Null: it is only read, or it is no copy. */
    copiedAt: made && !snapshot ? made.copied : null,
  };
}
/** `enter`: opens the door over this page. */
const ReadingIs = createContext<
  | (ReturnType<typeof useAccount> & {
      enter(part?: string): void;
      /** Null where the house has no such room. */
      replay: (() => void) | null;
      /** The desk of the account that stands here, on one of its trades or on a recorded hour. Null where there is none. */
      desk: ((to: { market?: MarketId; part?: string }) => void) | null;
      /** The house around the account that is read. */
      around: { house: House; opens: Open };
    })
  | null
>(null);
export const useReading = () => useContext(ReadingIs);
/** What stands on this page but isn't about the account that is read, such as the sign-in at the top: it leads where it does on every other page. */
export function Around({ children }: { children: ReactNode }) {
  const { house, opens } = { house: useContext(HouseIs), opens: useContext(Opens), ...useReading()?.around };
  return (
    <HouseIs.Provider value={house}>
      <Opens.Provider value={opens}>{children}</Opens.Provider>
    </HouseIs.Provider>
  );
}
/** When the account that stands here was copied, also once the reading was closed and Home is their ordinary one. Null: it is no copy, or only read. */
export function useCopiedAt(): number | null {
  const { copy } = usePlug(),
    reading = useReading(),
    now = useKnown(copy?.seen ?? copy?.now);
  return reading ? reading.copiedAt : now?.at === 'copied' ? now.made.copied : null;
}

function Reading({
  first,
  source,
  children,
  onChoose,
}: {
  first: First;
  source: Plug;
  children: ReactNode;
  onChoose: (() => void) | undefined;
}) {
  const house = useContext(HouseIs),
    opens = useContext(Opens),
    r = {
      ...useAccount(first, source, onChoose),
      enter: (part?: string) => house.leave?.({ room: 'door', ...(part ? { part } : {}) }),
      // From the house around this one: an account that is only read has no rooms of its own, and this one is open to everybody.
      replay: house.plug.replay && house.leave ? () => house.leave?.({ room: 'replay' }) : null,
      desk: house.leave && recordedOn() ? (to: { market?: MarketId; part?: string }) => house.leave?.({ room: 'desk', ...to }) : null,
      around: { house, opens },
    };
  /** What would tell of somebody's own money doesn't open. Every coin and the markets belong to everybody. A trade is chosen in the rows of the trades. */
  const stays = (page: Any | null | undefined): boolean => page?.k !== 'coin' && page?.k !== 'markets';
  // A read is local to Home. The session's time line, order tools and private account pages belong to the signed-in trader.
  // Keep the chart and its selected date mounted as the confirmed account takes over.
  return (
    <ReadingIs.Provider value={r}>
      <HouseIs.Provider
        value={
          r.snapshot
            ? {
                plug: source,
                finds: house.finds,
                open: (lane, at, id, page, walk) => {
                  if (!stays(page)) house.open(lane, at, id, page, walk);
                },
                desk: house.desk,
              }
            : house
        }
      >
        <Opens.Provider
          value={
            r.snapshot
              ? (page, at, fromId) => {
                  if (!stays(page)) opens(page, at, fromId);
                }
              : opens
          }
        >
          {children}
        </Opens.Provider>
      </HouseIs.Provider>
    </ReadingIs.Provider>
  );
}

export function Source({ phone = false }: { phone?: boolean }) {
  const { first, state, info, made, snapshot, focus, prices } = useReading()!;
  const moves = prices !== null && !!info && prices > info.at;
  const house = useContext(HouseIs),
    open = useOpen();
  const read = state?.at === 'read' ? state : null;
  const time = info?.at;
  const label =
    info && snapshot ? accountWord(info.address) : info?.address ? 'Hyperliquid' : made?.past ? 'Copied account' : accountWord(null);
  const withheld = snapshot && !info?.address;
  const [clear, confirm] = useState(false),
    [pending, wait] = useState(false);
  const restore = async (approved = false) => {
    if (!first.copy || pending || state?.at !== 'copied') return;
    if (state.asks && !approved) {
      confirm(true);
      return;
    }
    wait(true);
    try {
      const next = await first.copy.clear(approved);
      if (next?.at === 'copied') confirm(!!next.asks);
    } finally {
      wait(false);
    }
  };
  return (
    <div className="ft-first ft-source">
      <div className="ft-row">
        <span>
          {first.waits ? (
            'Your copy'
          ) : (
            <>
              {/* Whose it is was the first question of three who came for the first time. */}
              {withheld ? <span className="ft-whose">A public Hyperliquid account, address withheld</span> : label}
              {time ? (
                <>
                  <span className={withheld ? 'ft-dot' : undefined}> · </span>
                  {(snapshot ? 'Read ' : '') + hour(time)}
                </>
              ) : null}
              {snapshot ? (moves ? ' · Prices\u00a0live' : '') : ' · Your copy'}
              {snapshot && (read?.asks || read?.visiting) ? ' · Look\u00a0only' : ''}
            </>
          )}
        </span>
        <div className="ft-row ft-modes">
          {focus && !(snapshot && phone) ? (
            <button
              type="button"
              className="ft-link"
              onClick={() => (phone ? open('', coinOf(house.plug, focus.market)) : house.desk(focus.market))}
            >
              {phone ? 'Open trade' : 'Open desk'} ↗
            </button>
          ) : null}
          {read && !read.looks ? (
            <button type="button" className="ft-link" onClick={first.back}>
              Change
            </button>
          ) : null}
          {made && !clear ? (
            <button type="button" className="ft-link" disabled={pending} onClick={() => void restore()}>
              Clear
            </button>
          ) : null}
          {read?.looks ? (
            <button type="button" aria-label="Leave this account" className="ft-link" onClick={first.leave}>
              Leave
            </button>
          ) : (
            <button type="button" aria-label="Close reading" className="ft-link ft-close" onClick={first.leave}>
              ×
            </button>
          )}
        </div>
      </div>
      {state?.at === 'copied' && state.refused ? <p role="alert">{state.refused}</p> : null}
      {clear && state?.at === 'copied' && state.asks ? (
        <div className="ft-row ft-confirm">
          <p>{state.asks}</p>
          <button type="button" className="ft-link" disabled={pending} onClick={() => confirm(false)}>
            Keep
          </button>
          <button type="button" className="press" disabled={pending} onClick={() => void restore(true)}>
            Restore account
          </button>
        </div>
      ) : null}
    </div>
  );
}

function Acceptance({ quiet }: { quiet: boolean }) {
  const { first, state, info, snapshot } = useReading()!;
  const read = state?.at === 'read' ? state : null;
  const [pending, wait] = useState(false);
  const [expanded, expand] = useState(false);
  if (!info) return null;
  const different = cash(info.there) !== cash(info.here);
  const list = !!(info.left.length || info.turned.length || info.others.length || (info.elsewhere && cmp(info.elsewhere, '0') > 0));
  return (
    <div className="ft-accept">
      {info.byKey ? <small>{info.byKey}</small> : null}
      {info.restless ? <small>{info.restless}</small> : null}
      {different ? (
        <small>
          {/* The value above goes on with the prices. These two are of one moment, so that they can be laid side by side. */}
          When it was read: {cash(info.there)} on Hyperliquid · {cash(info.here)} here
        </small>
      ) : null}
      {list ? (
        <>
          <button type="button" className="ft-meta" aria-expanded={expanded} onClick={() => expand(!expanded)}>
            <span>{info.line ?? (info.others.length ? 'Other accounts (' + info.others.length + ')' : 'Account details')}</span>
            <span aria-hidden="true">{expanded ? '−' : '+'}</span>
          </button>
          {expanded ? (
            <div className="ft-list">
              {info.left.concat(info.turned).map((v, i) => (
                <p key={i}>{v.words}</p>
              ))}
              {info.elsewhere && cmp(info.elsewhere, '0') > 0 ? (
                <p>About {cash(info.elsewhere)} in vaults and staking stays on Hyperliquid.</p>
              ) : null}
              {info.others.map((o) => (
                <button
                  type="button"
                  className="ft-link"
                  key={o.address}
                  disabled={pending}
                  onClick={() => void first.copy?.read({ address: o.address })}
                >
                  Read {o.name} ↗
                </button>
              ))}
            </div>
          ) : null}
        </>
      ) : info.line ? (
        <small>{info.line}</small>
      ) : null}
      {read?.looks ? (
        <small>Your own account stays as it is. Leave this one to trade again.</small>
      ) : read?.visiting ? (
        <Keep quiet={quiet} />
      ) : read?.refused ? (
        <p role="alert">{read.refused}</p>
      ) : read?.asks ? (
        <>
          <small>Your current account here will be set aside. Use Clear to bring it back.</small>
          <button
            type="button"
            className="press"
            disabled={pending}
            onClick={() => {
              if (pending || !first.copy) return;
              wait(true);
              void first.copy.copy().finally(() => wait(false));
            }}
          >
            {pending ? 'Copying…' : 'Copy it here'}
          </button>
        </>
      ) : snapshot ? (
        <p role="status">Opening your account…</p>
      ) : null}
    </div>
  );
}

/** Read by somebody without an account: the door opens over it, and once they are through, it becomes their own by itself. */
/** `quiet`: another press on this card comes first. */
function Keep({ quiet }: { quiet: boolean }) {
  const { first, original, enter } = useReading()!;
  const who = useKnown(original.who),
    next = who?.next;
  if (first.visitor)
    return (
      <>
        <small>
          Keep a copy to trade with here. The copy isn’t real money.
          {first.now?.at === 'read' && first.now.found.address ? ' We save the address with your copy.' : ''}
        </small>
        <div className="ft-row ft-keep">
          <button type="button" className={quiet ? 'ft-link' : 'press'} onClick={() => void first.copy?.copy().then(() => enter('new'))}>
            Make an account to keep it
          </button>
          <button type="button" className="ft-link" onClick={() => void first.copy?.copy().then(() => enter())}>
            Sign in
          </button>
        </div>
      </>
    );
  return next?.wallet ? (
    <>
      <small>{who?.blocked} Then this copy is yours.</small>
      <button type="button" className="press" onClick={() => void next.start()}>
        {next.words}
      </button>
    </>
  ) : (
    <p role="status">Opening your account…</p>
  );
}

const COMING = 'Reading history…';
const mark = (n: number) => (n < 0 ? '−' : n > 0 ? '+' : '') + Math.abs(n) + '%';

/** Whose the figure above is: a copy to trade with, and what they opened on it themselves. */
function Whose({ copied }: { copied: number }) {
  const plug = usePlug(),
    own = ownFirst(
      (useKnown(plug.positions) ?? []).filter((p) => openedHere(p, copied)),
      copied,
    );
  if (!own.length) return <>A copy to trade with here. It isn’t real money.</>;
  const made = add(...own.map(madeInCents)),
    [one] = own;
  return (
    <span>
      Opened by you: {own.length === 1 ? baseOf(plug, one!.market) + ' ' + one!.side : own.length + ' trades'}{' '}
      <span className={tone(made)}>{cash(made, true)}</span>
    </span>
  );
}

export function ReadLine({ phone = false }: { phone?: boolean }) {
  const reading = useReading()!;
  const typed = useScenario();
  const { symbol, every, together, account, change, move, project, answer, calc, empty, focus } = reading;
  const { state, info, made, original, snapshot, borrowed, aged, copiedAt } = reading;
  // A figure of earlier says from when it is, and that the newest is on its way.
  const had = useHad(),
    why = useWhy('Your account', original.account, original.holdings),
    tick = useNow(15_000);
  const read_ = snapshot && aged !== null && tick - aged > AGO_MS ? aged : null;
  const before = read_ === null ? (snapshot ? null : had) : hadWords(read_, borrowed ? 'What the account had' : undefined);
  const updates = state?.at === 'copied' ? (snapshot ? 'Reading your account…' : why) : null;
  // Signing in starts a separate read. The visitor may already have a line while that read has only positions.
  const found = state?.at === 'read' || state?.at === 'copied' ? state.found : null;
  const [previous, keep] = useState(found);
  const whose = found?.reading ?? found?.at,
    met = useMemo(() => (whose === undefined ? 0 : Date.now()), [whose]);
  useEffect(() => {
    if (found?.history || !info?.address || info.address !== previous?.address) keep(found);
  }, [found, info?.address, previous?.address]);
  const saved = useKnown(made?.address ? original.copy?.history : undefined);
  const history = found?.history ?? made?.chart ?? (info?.address && info.address === previous?.address ? previous.history : null) ?? saved;
  const note = history ? 'No history yet' : reading.first.waits || (found && tick - met < PAST_MS) ? COMING : 'History unavailable';
  const read = history && history.points.length >= 2 ? history : null;
  // A new practice account can initially have just one point. Never replace the read with a shorter line
  // or with the previous practice account's values while the copy is being confirmed.
  const live = !snapshot && made && (made.address || (!read && !found)) ? original.worth('ALL', 'everything') : undefined;
  const own = useKnown(live);
  const current = live?.read();
  const record =
    made &&
    current?.is === 'known' &&
    current.at >= made.copied &&
    own &&
    own.length >= 2 &&
    (!read ||
      (own.length >= read.points.length &&
        own[0]!.t <= read.points[0]!.t &&
        own[own.length - 1]!.t >= read.points[read.points.length - 1]!.t))
      ? {
          points: own,
          words: borrowed
            ? 'Since this copy was made. Earlier history unavailable.'
            : 'What your account here is worth. Deposits and withdrawals affect this line.',
        }
      : read;
  const points = useMemo(() => (calc ? Array.from({ length: 41 }, (_, i) => calc(i - 20).change) : []), [calc]);
  const knownLine = points.length && points.every((p) => p !== null);
  const peak = Math.max(1, ...points.map((p) => Math.abs(toPixel(p ?? '0'))));
  const y = (n: number) => 85 - (74 * n) / peak;
  const path = points.map((p, i) => (i ? 'L' : 'M') + i * 25 + ' ' + y(toPixel(p ?? '0'))).join(' ');
  const total = account?.everything;
  const then = total && project && answer?.change ? add(total, answer.change) : total;
  const [whole, cents] = cash(then).split('.');
  const slide = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    change(Math.max(-20, Math.min(20, Math.round(((e.clientX - box.left) / box.width) * 400 - 200) / 10)));
  };
  return (
    <div className="ft-read">
      <Source phone={phone} />
      <header className="hero-head">
        {typed ? (
          <PriceTotal phone={phone} />
        ) : (
          <div className="hero-sum">
            <h2>
              {project
                ? borrowed
                  ? 'Projected account value'
                  : 'You would have'
                : (before ?? (copiedAt !== null ? 'Value of your copy' : borrowed ? 'Account value' : 'Everything you have'))}
            </h2>
            <strong>
              {whole}
              {cents ? <i>.{cents}</i> : null}
            </strong>
            <p>
              {project ? (
                <>
                  <span className={tone(answer?.change)}>{cash(answer?.change, true)}</span> · now {cash(total)}
                </>
              ) : (
                (updates ?? (copiedAt !== null ? <Whose copied={copiedAt} /> : empty ? 'No open trades or coins' : null))
              )}
            </p>
          </div>
        )}
        {empty || typed ? null : (
          <div className="ft-scale">
            {project ? (
              <button type="button" onClick={() => change(null)}>
                Back to now
              </button>
            ) : null}
            {focus ? (
              <button
                type="button"
                onClick={() => {
                  together(!every);
                  change(null);
                }}
              >
                {every ? 'Move ' + symbol + ' only' : 'Move all prices'}
              </button>
            ) : null}
            {project ? <b>{every ? question({ move: (move ?? 0) / 100 }) : symbol + ' ' + mark(move ?? 0)}</b> : null}
          </div>
        )}
      </header>
      {knownLine || record ? (
        <div className="ft-room">
          <div className="ft-plot">
            <Before record={record} note={note} coming={note === COMING} phone={phone} />
            {knownLine ? (
              <div className="ft-forecast">
                <span className="ft-caption">{every ? 'If every price moves' : 'If only ' + symbol + ' moves'}</span>
                <div
                  className="ft-bend"
                  role="slider"
                  tabIndex={0}
                  aria-disabled={typed ? true : undefined}
                  aria-label={every ? 'Move every price' : 'Move ' + symbol}
                  aria-valuemin={-20}
                  aria-valuemax={20}
                  aria-valuenow={move ?? 0}
                  aria-valuetext={mark(move ?? 0)}
                  onPointerDown={(e) => {
                    if (!typed && e.button === 0) {
                      e.currentTarget.setPointerCapture(e.pointerId);
                      slide(e);
                    }
                  }}
                  onPointerMove={(e) => {
                    if (e.currentTarget.hasPointerCapture(e.pointerId)) slide(e);
                  }}
                  onKeyDown={(e) => {
                    if (typed) return;
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                      e.preventDefault();
                      change(Math.min(20, Math.max(-20, (move ?? 0) + (e.key === 'ArrowRight' ? 1 : -1))));
                    } else if (e.key === 'Home') change(null);
                  }}
                >
                  <svg viewBox="0 0 1000 170" preserveAspectRatio="none" aria-hidden="true">
                    <defs>
                      <linearGradient id="ft-shade" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="170">
                        <stop stopColor="var(--up)" />
                        <stop offset=".499" stopColor="var(--up)" />
                        <stop offset=".501" stopColor="var(--down)" />
                        <stop offset="1" stopColor="var(--down)" />
                      </linearGradient>
                    </defs>
                    {[11, 48, 85, 122, 159].map((t) => (
                      <path
                        key={t}
                        d={'M0 ' + t + 'H1000'}
                        stroke={t === 85 ? 'var(--w4)' : 'var(--hair)'}
                        strokeDasharray={t === 85 ? '' : '2 4'}
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                    {[0, 250, 500, 750, 1000].map((x) => (
                      <path key={x} d={'M' + x + ' 0V170'} stroke="var(--hair)" vectorEffect="non-scaling-stroke" />
                    ))}
                    <path d={path + ' L1000 85H0Z'} fill="url(#ft-shade)" opacity=".08" />
                    <path d={path} stroke="url(#ft-shade)" strokeWidth="1.65" fill="none" vectorEffect="non-scaling-stroke" />
                  </svg>
                  <i style={{ left: ((move ?? 0) + 20) * 2.5 + '%' }}>
                    <b style={{ top: y(project ? toPixel(answer?.change ?? '0') : 0) / 1.7 + '%' }} />
                  </i>
                </div>
                <div className="ft-axis">
                  {(phone ? [-20, 0, 20] : [-20, -10, 0, 10, 20]).map((n) => (
                    <span key={n}>{n ? mark(n) : 'Now'}</span>
                  ))}
                </div>
              </div>
            ) : record && !empty ? (
              <div className="ft-forecast">
                <p role="status">Reading prices…</p>
              </div>
            ) : null}
          </div>
        </div>
      ) : empty ? null : (
        <p role="status">Reading prices…</p>
      )}
      {record ? <p className="ft-note">{record.words}</p> : null}
      {phone ? <Holds name="line" waits={!knownLine && !empty} /> : null}
    </div>
  );
}

function resultWords(amount: string, borrowed: boolean) {
  const direction = cmp(amount, '0');
  if (direction < 0) return borrowed ? 'the account loses' : 'you lose';
  if (direction > 0) return borrowed ? 'the account gains' : 'you gain';
  return borrowed ? 'the change is' : 'your change is';
}

export function Finding({ phone = false }: { phone?: boolean }) {
  const {
    symbol,
    focus,
    distance,
    set,
    change: rChange,
    bare,
    held,
    state,
    answer,
    end,
    there,
    late,
    empty,
    dust,
    snapshot,
    first,
    every,
    theirs,
    desk,
    original,
  } = useReading()!;
  const plug = usePlug(),
    m = useMarket(focus?.market);
  const books = useKnown(first.copy?.books);
  const exposed = focus && bare.includes(focus);
  /** The sentence above says what is missing, and their desk is where a stop can be tried on it. */
  const asksStop = !!(theirs && desk && !phone && there && exposed && !every);
  const sign = distance > 0 || (!distance && focus?.side === 'short') ? 1 : -1;
  const urgent = focus?.room != null && cmp(focus.room, '0.10') <= 0;
  const cover = focus ? coverOf(focus) : null;
  const amount = every ? answer?.change : end ? answer?.trades : null;
  // On a phone that desk isn't there, so the stop is tried right here, by the same sums.
  const sums = useMemo(
      () => (phone && theirs ? first.copy?.desk?.(original, theirs).borrowed?.tried?.whatIf : undefined),
      [phone, theirs, first.copy, original],
    ),
    triesHere = !!(sums && m && there && exposed && !every),
    [tried, attempt] = useState<{ on: Found | null; market: MarketId; stop: Dec } | null>(null),
    stop = triesHere && tried?.on === theirs && tried.market === focus.market && mayStand(focus, tried.stop) ? tried.stop : null,
    withIt = stop !== null && focus ? moveOf(sums!({ market: focus.market, stop }), focus, distance).change : null;
  const joins = joining(end);
  const borrowed = state?.at === 'read' && !state.found.address;
  const gone = answer?.ends.filter((p) => p.ends === 'liquidation') ?? [];
  const typed = useScenario();
  if (typed) {
    const row = focus ? typed.result?.ends.get(focus.market) : null;
    return (
      <div className="ft-first ft-finding">
        {row && focus ? (
          <>
            <div className="ft-row ft-instrument">
              <Face of={symbol!} share={m?.group === 'stock'} />
              <b>{symbol}</b>
              <span>
                {focus.leverage}× {focus.side}
              </span>
              <span>{priced(m, row.price)}</span>
            </div>
            <h2>
              {row.ends ? exitWord(row.ends, focus.side) : 'Still open'}.{' '}
              {cmp(row.change, '0') < 0 ? 'Loss' : cmp(row.change, '0') > 0 ? 'Gain' : 'Change'} from now{' '}
              <b className={tone(row.change)}>{cash(abs(row.change))}</b>.
            </h2>
            <small>Before fees</small>
            {!snapshot ? (
              <div className="price-profit">
                <span>P&amp;L at that price</span>
                <b className={tone(row.profit)}>{cash(row.profit, true)}</b>
              </div>
            ) : null}
          </>
        ) : (
          <p>
            {!typed.result ? (
              'Reading your prices and trades…'
            ) : typed.only ? (
              <>
                No open trade in {typed.only.symbol}. {snapshot ? 'What is owned of it' : 'What you own of it'}{' '}
                {cmp(typed.result.parts.coins, '0') < 0 ? 'loses' : 'gains'}{' '}
                <b className={tone(typed.result.parts.coins)}>{cash(abs(typed.result.parts.coins))}</b>.
              </>
            ) : (
              'No open trades at those prices.'
            )}
          </p>
        )}
      </div>
    );
  }
  return (
    <div className="ft-first ft-finding">
      {!snapshot && !first.copied ? (
        <p role="status">Updating your account…</p>
      ) : empty || dust ? (
        <>
          <h2>{empty ? 'No open trades or coins here.' : 'No open trades here, and less than a dollar.'}</h2>
          <button type="button" className="ft-link" onClick={first.back}>
            Read another address
          </button>
          {books?.[0] ? (
            <button type="button" className="ft-link" onClick={() => void first.copy?.read({ book: books[0]!.id })}>
              Look at a real account · {books[0].words}
            </button>
          ) : null}
        </>
      ) : !there ? (
        <p role="status">Reading positions and prices…</p>
      ) : (
        <>
          {focus ? (
            <div className="ft-row ft-instrument">
              <Face of={symbol!} share={m?.group === 'stock'} />
              <b>{symbol}</b>
              <span>
                {focus.leverage}× {focus.side}
              </span>
              <span>{priced(m, focus.mark)}</span>
            </div>
          ) : null}
          <h2>
            {stop !== null ? (
              `With ${aStop(focus!.side)} at ${priced(m, stop)}: `
            ) : focus && !every ? (
              cover?.is === 'part' ? (
                `Only ${many(cover.covered)} of ${borrowed ? 'the' : 'your'} ${many(focus.size)} ${symbol} ${focus.side} have an ${stopNoun(focus.side)}${cover.one ? ' at ' + priced(m, cover.at) : ''}. `
              ) : (
                <>
                  {borrowed ? 'The' : 'Your'} {symbol} {focus.side}
                  {exposed
                    ? ` has no ${stopNoun(focus.side)}. `
                    : cover?.is === 'whole'
                      ? ` has an ${stopNoun(focus.side)} at ` + priced(m, cover.at) + '. '
                      : cover?.is === 'late'
                        ? ` has an ${stopNoun(focus.side)} at ` + priced(m, cover.at) + ', after its liquidation. '
                        : cover?.is === 'fired'
                          ? ` has an ${stopNoun(focus.side)} still filling. `
                          : ' is open. '}
                </>
              )
            ) : null}
            {every ? 'If every price' : stop !== null ? 'if it' : 'If it'} {sign === 1 ? 'rises' : 'falls'}{' '}
            <Percent
              label="Price change in percent"
              value={Math.abs(distance)}
              change={(n) => (every ? rChange(n * sign) : set(n * sign))}
            />{' '}
            {stop !== null && amount != null && withIt !== null ? (
              <>
                {resultWords(withIt, borrowed)} <b className={tone(withIt)}>{cash(abs(withIt))}</b>
                {cmp(withIt, amount) === 0 ? ' either way' : `, not ${cash(abs(amount))}`}.
              </>
            ) : amount != null && stop === null ? (
              <>
                {resultWords(amount, borrowed)} <b className={tone(amount)}>{cash(abs(amount))}</b>
                {held ? ' across open trades' : ''}.
              </>
            ) : (
              'the result is unknown.'
            )}
          </h2>
          <small>
            {asOf(late) ? `${asOf(late)} · before fees` : 'From now · before fees'}
            {!every && end?.ends && end.ends !== 'liquidation' ? ' · ' + end.ends + ' at ' + priced(m, end.price) : ''}
            {stop !== null ? ' · only tried, nothing was sent' : ''}
            {!every && joins ? ` · ${joins} waiting ${joins === 1 ? 'order fills' : 'orders fill'} on the way` : ''}
          </small>
          {held ? (
            <p>
              Including {symbol} held in coins, the account changes by {cash(answer?.change, true)}.
            </p>
          ) : null}
          {!every && urgent && !gone.length ? <p>Liquidation is about {pct(focus.room, 1, false)} away at current prices.</p> : null}
          {!every && (focus?.guardsRead === 'unknown' || focus?.guardsRead === 'old') ? (
            <p>{stopCap(focus?.side)} couldn’t be verified.</p>
          ) : null}
          {gone.length ? (
            <p>{gone.map((p) => baseOf(plug, p.market)).join(', ')} · liquidation on the way. The exchange may keep more.</p>
          ) : null}
          {answer?.unsure ? <p>A liquidation on the way can’t be ruled out.</p> : null}
        </>
      )}
      {!snapshot && focus ? <Follow phone={phone} /> : null}
      {asksStop ? (
        <button
          type="button"
          className="press"
          onClick={() => {
            askAccount(theirs!.at);
            desk!({ market: focus!.market });
          }}
        >
          Try {aStop(focus!.side)} on {symbol}
        </button>
      ) : null}
      {triesHere ? (
        <TryStop
          key={focus.market}
          trade={focus}
          m={m!}
          stop={stop}
          set={(next) => attempt(next === null ? null : { on: theirs, market: focus.market, stop: next })}
        />
      ) : null}
      {there ? <CostliestTenMinutes past={empty || dust} phone={phone} /> : null}
      {!empty && !dust && there ? <Tonight /> : null}
      <Acceptance quiet={asksStop || (triesHere && stop === null)} />
      <Holds name={phone ? 'warning-phone' : 'warning'} waits={!there && !empty} />
    </div>
  );
}

/** An amount never leaves its sign on the line before: a word joiner stands between them. */
const together = (amount: string): string => amount.replace(/^[+−-]/, '$&\u2060');

/** How the exchange is asked about its past. Null: nobody knows any more whose account it is. */
const fromOf = ({ address, book }: Pick<Found, 'address' | 'book'>): ReplayFrom | null => (address ? { address } : book ? { book } : null);
type Ahead = ReturnType<NonNullable<ReplayPart['ahead']>>;
const NOBODY_LOOKED: Ahead = still<Time | null>({ is: 'unknown', why: '' }),
  UNHELD: Live<ReplayHeld> = still<ReplayHeld>({ is: 'unknown', why: '' });
/** The ten minutes of an account that was only read are looked for as soon as it stands here: whoever asks for them has them at once. */
export function useAhead(): { began: Known<Time | null>; held: ReplayHeld | null } {
  const { original, state } = useReading()!;
  const found = state?.at === 'read' ? state.found : null,
    [address, book, replay] = [found?.address ?? null, found?.book ?? null, original.replay];
  const [looking, look] = useState<Ahead>(NOBODY_LOOKED);
  useEffect(() => {
    const from = fromOf({ address, book });
    look((from && replay?.ahead?.(from)) || NOBODY_LOOKED);
  }, [address, book, replay]);
  return { began: useLive(looking), held: useKnown(looking.held ?? UNHELD) };
}

/** Under a read or copied account whose trades are already known: enter Both futures for that exact account. `past`: nothing is open there any more, so this stands here only once such minutes were found. */
export function CostliestTenMinutes({ past = false, phone = false }: { past?: boolean; phone?: boolean }) {
  const { info, borrowed, replay, theirs, desk, original } = useReading()!;
  const [opening, opens] = useState(false),
    [fault, tell] = useState(''),
    here = useRef(theirs),
    button = useRef<HTMLButtonElement>(null),
    asked = useRef(0);
  here.current = theirs;
  useEffect(() => tell(''), [theirs]);
  // The search can take a minute. Whoever does something else meanwhile, or leaves this page, isn't taken away from it when it ends.
  useEffect(() => {
    if (!opening) return;
    const drop = (): void => {
        asked.current++;
        opens(false);
      },
      other = (e: Event): void => {
        if (!(e.target instanceof Node && button.current?.contains(e.target))) drop();
      };
    window.addEventListener('pointerdown', other, true);
    window.addEventListener('keydown', other, true);
    return () => {
      window.removeEventListener('pointerdown', other, true);
      window.removeEventListener('keydown', other, true);
      drop();
    };
  }, [opening]);
  const seen = useSyncExternalStore(watchRecentReplay, () => recentReplay(info?.address));
  const { began: ahead, held } = useAhead();
  const began = ahead.is === 'known' ? ahead.value : null,
    none = ahead.is === 'known' && ahead.value === null;
  if (!replay || (past && !began && !seen)) return null;
  const when = began ? `: ${dateTime(began)}` : '',
    lost = began ? lostInThem(held) : null;
  // It says what somebody gets, not what we call it: most people meet this line before they know the room behind it.
  const line = seen ? (
    `${borrowed ? 'The ten minutes that cost this account most' : 'The ten minutes that cost you most'} · ${dateTime(seen.startMs)}${seen.traderChangeBeforeFunding !== undefined ? ` · ${together(signedUsd(seen.traderChangeBeforeFunding))}` : ''}`
  ) : ahead.is === 'loading' ? (
    opening ? (
      'They open here once they are found. This can take a minute.'
    ) : (
      `Looking for the ten minutes that cost ${borrowed ? 'this account' : 'you'} most…`
    )
  ) : none ? (
    'No costly ten minutes to show here. Try a recorded trade.'
  ) : lost && held ? (
    <>
      {dateTime(held.startMs)}: {theTrades(held, borrowed ? 'its' : 'your')} lost <b className="down">{cash(lost)}</b> in ten minutes. What
      would you {borrowed ? 'have done' : 'do differently'}?
    </>
  ) : borrowed ? (
    `This account had ten costly minutes${when}. What would you have done?`
  ) : (
    `You had ten costly minutes${when}. What would you do differently?`
  );
  // The desk of an account that was only read turns to that very moment, on the place in the chart where the next ten minutes would stand.
  const hour = async (): Promise<void> => {
    if (!theirs || !desk || opening) return;
    if (none) return desk({ part: FIRST });
    opens(true);
    tell('');
    const mine = ++asked.current,
      it = await original.replay!.fromAddress(fromOf(theirs)!).catch(() => null);
    if (here.current !== theirs || asked.current !== mine) return;
    opens(false);
    if (!it?.ok || !it.value.ok)
      return tell(it?.ok ? (it.value.ok ? '' : it.value.words) : (it?.words ?? 'The ten minutes did not load. Try again.'));
    bringTheirs(original.replay!, it.value.scenario, readingAs(theirs.at, theirs.address ?? theirs.book));
    desk({ part: THEIRS });
  };
  return (
    <button
      type="button"
      ref={button}
      className="ft-query"
      aria-busy={opening}
      onClick={!phone && theirs && desk && (none || fromOf(theirs)) ? () => void hour() : replay}
    >
      <span>{fault || line}</span>
      <b>{opening ? '…' : '↗'}</b>
    </button>
  );
}

/**
 * The night watch reads a real public account by itself, in a tab that can stay open. It speaks about the account on the screen, whoever's it is. It knows
 * nothing of a copy: beside stops that were just set on one it would say that they are missing, so it isn't offered there.
 */
export function Tonight() {
  const { info, borrowed, made } = useReading()!;
  if (borrowed || made || !info?.address) return null;
  return (
    <a className="ft-query" href={`/walk-away#${info.address}`} target="_blank" rel="noreferrer">
      <span>Can this account be left alone tonight?</span>
      <b>↗</b>
    </a>
  );
}

/** One useful action on the practice account. Remember only which tools were opened for this copy. */
function Follow({ phone }: { phone: boolean }) {
  const { original, made, focus, symbol, editing, edit, bare, ready, beside } = useReading()!;
  const house = useContext(HouseIs);
  const open = useOpen();
  const market = useMarket(focus?.market);
  const reading = useKnown(original.reading);
  const positions = useKnown(original.positions);
  const saved = useMemo(() => original.kept?.('first-look-tools', { copy: 0, stop: false, half: false, opened: false }), [original]);
  const previous = useKnown(saved);
  if (!focus || !symbol || !made || (!ready && !editing)) return null;
  const done = previous?.copy === made.copied ? previous : { copy: made.copied, stop: false, half: false, opened: false };
  const used = (what: 'stop' | 'half' | 'opened') => saved?.set({ ...done, [what]: true });
  if ((!ready && editing) || (bare.includes(focus) && (editing || !done.stop))) {
    return (
      <>
        <button
          type="button"
          className="ft-query"
          aria-expanded={editing}
          onClick={() => {
            if (!editing) used('stop');
            edit(!editing);
          }}
        >
          <span>{editing ? `An ${stopNoun(focus.side)} on ` + symbol : `Try an ${stopNoun(focus.side)} on ` + symbol}</span>
          <b>{editing ? 'Hide' : '↗'}</b>
        </button>
        {editing ? <Stop key={focus.market} source={original} trade={focus} updating={!ready} phone={phone} /> : null}
      </>
    );
  }
  const query = 'close half of ' + symbol.toLowerCase();
  // The same first match as the search line. Don't suggest it for two markets with the same name.
  const match = done.half || beside ? null : formsOf(original, query)[0];
  const draft = !match?.which && match?.page.k === 'sure' ? match.page.draft : null;
  if (draft?.do === 'close' && draft.share === '0.5' && draft.market === focus.market) {
    const preview = original.preview(draft);
    if (
      preview.size &&
      cmp(preview.size, '0') > 0 &&
      cmp(preview.size, focus.size) < 0 &&
      !preview.problems.some((p) => p.weight === 'stops')
    ) {
      return (
        <div className="ft-follow">
          <p>
            Closing half would leave you {focus.side}{' '}
            <b>
              {many(sub(focus.size, preview.size), 32)} {symbol}
            </b>
            .
          </p>
          <button
            className="ft-query"
            type="button"
            onClick={() => {
              showLine(original, query);
              used('half');
            }}
          >
            <span>{query}</span>
            <b>See it ↗</b>
          </button>
        </div>
      );
    }
  }
  if (done.opened) return null;
  const detail = reading?.all.find((f) => f.market === focus.market && f.opens.to === 'break even');
  const unsure = positions?.some((p) => p.guardsRead === 'old' || p.guardsRead === 'unknown');
  const walk = !unsure && bare.length > 0 && phone;
  return (
    <div className="ft-follow">
      <p>
        {walk
          ? bare.length === 1
            ? `One open trade has no ${stopNoun(bare[0]?.side)}.`
            : `${bare.length} open trades have no ${bare.every((p) => p.side === 'long') ? 'auto-sell' : bare.every((p) => p.side === 'short') ? 'auto-close' : 'auto-sell or auto-close'}.`
          : (detail?.words ?? (
              <>
                You entered at <b>{priced(market, focus.entry)}</b>. Open P&L{' '}
                <b className={tone(focus.profit)}>{cash(focus.profit, true)}</b>.
              </>
            ))}
      </p>
      <button
        className="ft-query"
        type="button"
        onClick={() => {
          used('opened');
          if (walk) showLine(original, 'Can I walk away?');
          else if (phone) open('', coinOf(original, focus.market));
          else house.desk(focus.market);
        }}
      >
        <span>{walk ? 'Can I walk away?' : phone ? 'Open the ' + symbol + ' chart' : 'Open the desk on ' + symbol}</span>
        <b>↗</b>
      </button>
    </div>
  );
}
