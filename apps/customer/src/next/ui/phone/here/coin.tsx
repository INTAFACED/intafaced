/**
 * A coin on the phone for whoever trades with the money of this browser. It is the ordinary page with the account on it: the order with its stop, the open
 * trade, or the trades of an address they gave, which are only read. One place under the thumb holds what can be done, and one press leads back.
 */
import { useCallback, useContext, useEffect, useEffectEvent, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { ifClosed } from '../../../base/at-price.ts';
import { useBorrowed } from '../../../base/borrowed.ts';
import { isBrief } from '../../../base/brief.ts';
import { stoodAt } from '../../../base/first-picture.ts';
import { currentStop, positionsWithExits } from '../../../base/held.ts';
import { fillLines } from '../../../base/last-trade.ts';
import { tradesHere } from '../../../base/outside.ts';
import { onAsked } from '../../../base/own-line.ts';
import { firstOrder } from '../../../base/play-sums.ts';
import { BACK_TO_PLAY } from '../../../base/play-words.ts';
import { stopCap } from '../../../base/stop-words.ts';
import { madeInCents } from '../../../base/total.ts';
import { useLive } from '../../../base/use-live.ts';
import { away } from '../../../base/windows.ts';
import type { Dec, Draft, Position } from '../../../plug.ts';
import type { Asset } from '../../../plug/markets.ts';
import type { Mark, Span } from '../../columns/chart.tsx';
import { Moves, useMarks } from '../../columns/coin.tsx';
import { HouseIs, Sign, cash, priced, tone, useAsset, useKnown, useMarket, usePlug } from '../../columns/kit.tsx';
import { useOwnLast } from '../../columns/own-last.ts';
import { coinOf, idOf } from '../../columns/trail.ts';
import { showLine } from '../../first/entry.ts';
import { Lens } from '../../glass/parts.tsx';
import { PhoneCandles } from '../candles.tsx';
import { makes } from '../cents.ts';
import { CoinCells, CoinHead, HIGH, PhoneCoin, Risk, SPANS } from '../coin.tsx';
import { Finger } from '../finger.tsx';
import { Opens, useOpens, type Any, type Open } from '../opens.ts';
import { There, ThereActs, ThereSays, makeSpot, useSpot, type Spot } from '../there.tsx';
import { OwnCard, OwnElsewhere, PlayCard } from './card.tsx';
import { AskLine, OrderHere, Receipt, type Lines } from './glass.tsx';
import './here.css';

/** Whoever trades here has the page with their account on it. A coin that can only be owned keeps the ordinary one. */
export function CoinIs({ id, at }: { id: string; at: number }): JSX.Element {
  const a = useAsset(id),
    here = tradesHere(useKnown(usePlug().who));
  return here && a?.future ? <HereCoin a={a} future={a.future} at={at} /> : <PhoneCoin id={id} at={at} />;
}
/** Under this page lies Home, so its button says so. */
export const HomeInstead = ({ of, children }: { of: Any; children: ReactNode }): ReactNode =>
  of.k === 'coin' ? <ToHome>{children}</ToHome> : children;
function ToHome({ children }: { children: ReactNode }): ReactNode {
  const here = tradesHere(useKnown(usePlug().who)),
    open = useOpens();
  return here ? (
    <button type="button" className="sh-home" onClick={() => open({ k: 'home' }, -1)}>
      <svg viewBox="0 0 18 18" aria-hidden>
        <path d="M3 8.200 9 3l6 5.200V15H3zM7.200 15v-4h3.600v4" />
      </svg>
      Home
    </button>
  ) : (
    children
  );
}

/** So long the page has stood still before the line comes. */
const STILL_MS = 810;
/** Once for each time the app is opened. */
let came = false;
/** The coin their play money stood at when they asked for their own trades: the way back ends there. */
let left: string | null = null;
/** The reading whose last trade this phone has gone to already. */
let led: number | null = null;

/** While an address is read, every part of the page asks that account, and nothing on it can be sent. */
function HereCoin(p: { a: Asset; future: string; at: number }): JSX.Element {
  const house = useContext(HouseIs),
    opens = useOpens(),
    own = useBorrowed(house.plug),
    around = useMemo(() => (own ? { ...house, plug: own } : house), [house, own]);
  return (
    <HouseIs.Provider value={around}>
      <Page
        {...p}
        own={!!own}
        back={() => {
          void house.plug.copy?.clear();
          if (left !== null && left !== p.a.id) opens({ k: 'coin', id: left }, p.at - 1);
          left = null;
        }}
        read={(address) => {
          left = p.a.id;
          return house.plug.copy?.read({ address });
        }}
      />
    </HouseIs.Provider>
  );
}
function Page({
  a,
  future,
  at,
  own,
  back,
  read,
}: {
  a: Asset;
  future: string;
  at: number;
  own: boolean;
  back(): void;
  read: Parameters<typeof AskLine>[0]['read'];
}): JSX.Element {
  const plug = usePlug(),
    opens = useOpens(),
    [span, set] = useState<Span>('1D'),
    [spot] = useState(makeSpot),
    [more, turn] = useState(false),
    [asked, ask] = useState<Draft | null>(null),
    [line, say] = useState(false),
    p = positionsWithExits(useLive(plug.positions))?.find((x) => a.markets.includes(x.market)) ?? null,
    market = p?.market ?? future,
    m = useMarket(market),
    ready = [useLive(plug.positions), useLive(plug.account)].every((now) => 'value' in now),
    { last, ended, before } = useOwnLast(market),
    fills = useMemo(() => (own ? (last?.fills ?? ended?.fills) : undefined), [own, last, ended]),
    rings = useMemo(() => fills && fillLines(fills), [fills]);
  const theirs = useRef(own);
  theirs.current = own;
  /** Under the thumb: the order that is in its review lays its glass there. */
  const [foot, setFoot] = useState<HTMLElement | null>(null),
    [receipt, tell] = useState<Lines | null>(null);
  const open = useCallback<Open>(
    (page, to, fromId) => {
      // What two lines can say stands on this page. Everything else has its whole review in a sheet of its own.
      if (page?.k === 'sure' && !own && isBrief(page.draft) && 'market' in page.draft && page.draft.market === market) {
        spot.set(null);
        turn(false);
        say(false);
        tell(null);
        ask(page.draft);
      } else opens(page, to, fromId);
    },
    [opens, own, market, spot],
  );
  useEffect(() => {
    if (own) {
      ask(null);
      say(false);
    }
    spot.set(null);
  }, [own, spot]);
  // ---- the picture reaches as far back as their trade does
  const since = own ? (last?.openedAt ?? ended?.fills[0]?.at) : undefined;
  useEffect(() => {
    if (since === undefined) return;
    const days = (Date.now() - since) / 86_400_000;
    set(days < 0.97 ? '1D' : days < 6.8 ? '1W' : days < 29 ? '1M' : '1Y');
  }, [since]);
  // ---- where their last trade was, there the page goes, once and only while nothing was pressed
  const newest = useOwnLast(),
    first = own ? (newest.ended?.market ?? newest.last?.market) : undefined,
    reading = plug.borrowed?.at ?? null,
    pressed = useRef(false);
  const lead = useEffectEvent((to: string) => {
    if (led === reading) return;
    led = reading;
    if (!pressed.current && !a.markets.includes(to)) opens(coinOf(plug, to), at - 1);
  });
  useEffect(() => {
    if (first) lead(first);
  }, [first]);
  useEffect(() => {
    pressed.current = false;
    if (!own) return;
    const press = (): void => void (pressed.current = true);
    addEventListener('pointerdown', press, true);
    return () => removeEventListener('pointerdown', press, true);
  }, [own]);
  // ---- the line that asks for their own trades comes once, after the page has stood still
  const waits = !own && ready && !p && !asked && !came;
  useEffect(() => {
    if (!waits) return;
    let timer = 0,
      quiet = 0;
    const look = (): void => {
        clearTimeout(timer);
        const stood = stoodAt();
        if (away() || stood === null) return void (timer = window.setTimeout(look, 200));
        const left = Math.max(stood, quiet) + STILL_MS - performance.now();
        if (left > 0) timer = window.setTimeout(look, left);
        else {
          came = true;
          say(true);
        }
      },
      // Whoever has begun something here isn't asked anything any more.
      busy = (): void => {
        came = true;
        clearTimeout(timer);
      };
    quiet = performance.now();
    look();
    addEventListener('pointerdown', busy, true);
    return () => {
      clearTimeout(timer);
      removeEventListener('pointerdown', busy, true);
    };
  }, [waits]);
  useEffect(
    () =>
      own
        ? undefined
        : onAsked(() => {
            came = true;
            ask(null);
            tell(null);
            say(true);
          }),
    [own],
  );
  useEffect(() => {
    if (!more) return;
    const shut = (e: PointerEvent): void => {
      if (!(e.target as Element | null)?.closest('.c-acts')) turn(false);
    };
    addEventListener('pointerdown', shut, true);
    return () => removeEventListener('pointerdown', shut, true);
  }, [more]);
  /** The search lies on Home. The hand is in it at once: a phone brings up its keyboard only for a field that is taken in the press itself. */
  const find = (text = ''): void => {
    flushSync(() => opens(null, -1));
    showLine(plug, text);
    document.querySelector<HTMLInputElement>('.ph .dock input')?.focus();
  };
  const cover = p && currentStop(p),
    quote = useKnown(plug.quote(market)),
    stop = p?.stop?.trigger ?? null,
    ifStop = p && stop && cover?.is === 'whole' ? atPrice(plug, p, stop) : null,
    note = own ? (
      p ? (
        <>
          {PERIOD[span]} · <b>Drag the amount to compare prices.</b>
        </>
      ) : (
        `${a.name ?? a.symbol} · ${PERIOD[span]}`
      )
    ) : p && stop && ifStop ? (
      <>
        {PERIOD[span]} ·{' '}
        <b>
          {stopCap(p.side)} {priced(m, stop)}
        </b>{' '}
        · <b className={tone(ifStop)}>{makes(ifStop)}</b> with fees
      </>
    ) : (
      `${a.name ?? a.symbol} · ${PERIOD[span]}`
    );
  // The first order stands there ready. Whoever has traded says what they want themselves, above all right after a loss.
  const traded = !!useKnown(plug.fills)?.length,
    start = !p && !traded && m && quote?.mark ? firstOrder(m, quote.mark) : null,
    form = (side: 'long' | 'short'): Any => ({ k: 'trade', id: a.id, market: future, side }),
    acts: [string, Any | null, string?][] = p
      ? [
          [
            stop ? `Edit ${stopCap(p.side).toLowerCase()}` : `Set a ${stopCap(p.side).toLowerCase()}`,
            { k: 'exit', id: a.id, market, what: 'stop' },
            stop ? '' : 'main',
          ],
          ['Close', { k: 'sure', draft: { do: 'close', market, share: '1', kind: 'market' } }, stop ? 'main' : ''],
        ]
      : traded
        ? [
            ['Long', form('long'), 'main'],
            ['Short', form('short')],
          ]
        : [
            ['Review $500 buy', start && { k: 'sure', draft: start }, 'main wide'],
            ['Long', form('long')],
            ['Short', form('short')],
          ],
    rest: [string, Any][] = p
      ? [
          ['Long', form('long')],
          ['Short', form('short')],
          ['Close part', { k: 'close', id: a.id, market, share: '0.5' }],
          ['Target', { k: 'exit', id: a.id, market, what: 'target' }],
          ['Turn around', { k: 'sure', draft: { do: 'flip', market } }],
          ['Alert', { k: 'alert', id: a.id, market: a.main }],
        ]
      : [
          ...(a.own ? [['Buy', { k: 'swap', id: a.id, way: 'buy' }] as [string, Any]] : []),
          ['Alert', { k: 'alert', id: a.id, market: a.main }],
        ];
  return (
    <Opens.Provider value={open}>
      <div className="sh-body here">
        <CoinHead a={a} />
        {own && (last || ended) ? (
          <p className="h-left" role="status">
            {last ? (
              <>
                <b className={tone(last.left)}>{cash(last.left, true)}</b>{' '}
                {last.funding === null ? 'after fees, before funding' : 'after fees and funding'}
              </>
            ) : (
              <>
                <b>{ended!.reading ? 'Last trade' : 'Result not known'}</b>{' '}
                {ended!.reading ? 'Its beginning is still being read' : 'It began before what can be read'}
              </>
            )}
          </p>
        ) : null}
        {!own && p ? <Risk a={a} at={at} primary={market} /> : null}
        <div className="c-chart">
          <Drawn a={a} market={market} span={span} spot={spot} own={own} p={p} ifStop={ifStop} asked={own ? null : asked} rings={rings} />
        </div>
        <There a={a} market={market} spot={spot} ask={note} />
        <div className="spans">
          <Lens<Span> of={SPANS} on={span} set={set} label="How far back" />
          <button type="button" className="c-tell" aria-label="Search" onClick={() => find()}>
            <Sign of="find" />
          </button>
        </div>
        {own ? (
          <>
            <OwnCard a={a} m={m} p={p} last={last} ended={ended} before={before} />
            <OwnElsewhere but={market} go={(to) => opens({ k: 'coin', id: idOf(plug, to) }, at - 1)} />
          </>
        ) : asked ? (
          <OrderHere
            key={JSON.stringify(asked)}
            a={a}
            m={m}
            p={p}
            draft={asked}
            at={at}
            foot={foot}
            cancel={() => ask(null)}
            done={(lines) => {
              ask(null);
              tell(lines);
            }}
          />
        ) : p ? (
          <PlayCard a={a} m={m} p={p} stop={stop} ifStop={ifStop} />
        ) : (
          <>
            <CoinCells a={a} />
            <Moves a={a} said />
          </>
        )}
        <div className="sh-end tall" />
      </div>
      <div className="c-acts nodrag here" ref={setFoot}>
        {own ? (
          <>
            <Find press={find} />
            <div className="c-bar float">
              <button type="button" className="main" onClick={back}>
                {BACK_TO_PLAY} <Sign of="go" />
              </button>
            </div>
          </>
        ) : asked ? null : receipt ? (
          <Receipt of={receipt} shut={() => tell(null)} />
        ) : line ? (
          <AskLine read={read} arrived={() => theirs.current} drop={back} shut={() => say(false)} find={find} />
        ) : (
          <>
            {more ? (
              <div className="c-more float">
                {[...rest, ...(p ? [] : [['Show my trades', null] as const])].map(([w, page]) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => {
                      turn(false);
                      if (page) open(page, at);
                      else say(true);
                    }}
                  >
                    {w}
                  </button>
                ))}
              </div>
            ) : null}
            {p ? <Find press={find} /> : null}
            <div className="c-bar float">
              <ThereActs
                a={a}
                market={market}
                at={at}
                spot={spot}
                or={acts.map(([w, page, k]) => (
                  <button key={w} type="button" className={k ?? ''} disabled={!page} onClick={() => page && open(page, at)}>
                    {w}
                  </button>
                ))}
              />
              <button
                type="button"
                className={`dots${more ? ' on' : ''}`}
                aria-label="More"
                aria-expanded={more}
                onClick={() => turn(!more)}
              >
                <svg viewBox="0 0 16 16" aria-hidden>
                  <path d={more ? 'M4 4l8 8M12 4l-8 8' : 'M3.500 8h.01M8 8h.01M12.500 8h.01'} />
                </svg>
              </button>
            </div>
          </>
        )}
      </div>
    </Opens.Provider>
  );
}
const PERIOD: Record<Span, string> = { '1D': '24 hours', '1W': '7 days', '1M': '30 days', '1Y': '12 months' };
const ASK = 'Show me Nvidia and gold';
const Find = ({ press }: { press(text?: string): void }): JSX.Element => (
  <button type="button" className="h-find" onClick={() => press(ASK)}>
    <Sign of="find" />
    {ASK}
  </button>
);
/** What the whole trade comes to where it ends, fees and funding with it. */
const atPrice = (plug: ReturnType<typeof usePlug>, p: Position, price: Dec): Dec | null => {
  const one = plug.whatIf({ [p.market]: price }).positions.find((x) => x.market === p.market);
  return one ? ifClosed(one) : null;
};
/** The chart with the trade on it. The amount at the axis can be taken: on play money it moves the stop, on a trade that is only read it compares prices. */
function Drawn({
  a,
  market,
  span,
  spot,
  own,
  p,
  ifStop,
  asked,
  rings,
}: {
  a: Asset;
  market: string;
  span: Span;
  spot: Spot;
  own: boolean;
  p: Position | null;
  ifStop: Dec | null;
  asked: Draft | null;
  rings: ReturnType<typeof fillLines> | undefined;
}): JSX.Element {
  const plug = usePlug(),
    m = useMarket(a.main),
    theirs = useMarks(a),
    at = useSpot(spot),
    now = p ? cash(madeInCents(p), true) : null,
    then = own && at && p ? plug.whatIf({ [p.market]: at }).positions.find((x) => x.market === p.market)?.profit : null,
    moving = asked?.do === 'protect' && asked.stop !== 'keep' && asked.stop !== 'none' && asked.stop !== 'entry' ? asked.stop : null;
  const marks = useMemo<readonly Mark[]>(() => {
    const point: Mark[] = at
      ? [{ price: at, word: '', kind: 'new', ...(then != null ? { says: cash(then, true) } : {}) }]
      : moving
        ? [{ price: moving, word: 'New stop', kind: 'new' }]
        : [];
    return [
      ...theirs.map((q): Mark => {
        if (own && q.kind === 'entry' && !at && now) return { ...q, says: now, grab: true };
        if (!own && q.kind === 'stop' && !at && !moving && ifStop) return { ...q, says: makes(ifStop), grab: true };
        return q;
      }),
      ...point,
    ];
  }, [theirs, at, then, moving, own, now, ifStop]);
  // Where nothing of theirs is open there is nothing to compare, and nobody's money to size a trade with.
  const point = asked || (own && !p) ? undefined : spot.set;
  return (
    <Finger m={m} marks={marks} span={span} point={point} says={<ThereSays a={a} market={market} spot={spot} />}>
      <PhoneCandles market={a.main} m={m} span={span} marks={marks} grip height={HIGH} fills={rings} />
    </Finger>
  );
}
