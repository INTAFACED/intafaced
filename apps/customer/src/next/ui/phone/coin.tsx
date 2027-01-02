import { trailShown } from '../../base/trail-same.ts';
import { madeInCents } from '../../base/total.ts';
import { DateAhead } from '../columns/dates-way.tsx';
import { SpreadRows } from '../columns/spread';
import { CloseHalf, Reads } from '../columns/close-half.tsx';
import { groupReasons, halfOf } from '../columns/half.ts';
/** A coin, a share or a metal on the phone: its price, its chart with what is yours on it, your trade between its stop and its target, and what you can do under the thumb. */
import { lateSays, several, shareCovered } from '../../base/cover.ts';
import { NY_CLOSE, dayIn } from '../../base/day.ts';
import { positionsWithExits } from '../../base/held.ts';
import { currentStop } from '../../base/held-now.ts';
import { cmp, neg, toPixel } from '../../base/dec.ts';
import { useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { atExit } from '../../base/exits.ts';
import { makes } from '../columns/cents.ts';
import { stopAction, stopCap } from '../../base/stop-words.ts';
import { short } from '../../base/format.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import { WarmUsual } from '../../base/use-smaller-next.ts';
import type { Draft, Exit, Live, Owned, Side, MarketId } from '../../plug.ts';
import type { Asset } from '../../plug/markets.ts';
import type { Mark, Span } from '../columns/chart.tsx';
import { staysInWallet } from '../columns/can-pay.ts';
import { walletSells } from '../columns/can.ts';
import { useTradesFromWallet } from '../from-wallet/form.ts';
import { CoinWalletLines } from '../from-wallet/phone.tsx';
import { Moves, Yours, useMarks } from '../columns/coin.tsx';
import { Face, Moved, MovedIn, Price, Sign, plain, useKnown, useMarket, usePlug } from '../columns/kit.tsx';
import { useAsset, useStep } from '../columns/pieces.tsx';
import { cash, pct, priced, tone } from '../columns/figure.ts';
import { replayFrom } from '../desk/past/now.ts';
import { PastRoom } from './past/way.ts';
import { LateHere } from '../columns/late-here.tsx';
import { ReadyHere } from '../columns/ready-here.tsx';
import { ScanHere } from '../columns/scan-here.tsx';
import { mayLeave, useLeft } from '../columns/left.ts';
import { useUnconnected, Why } from '../columns/state.tsx';
import { useOfDays, useOnce, useSellUnread } from '../columns/state-move.tsx';
import { coinRisks, known, type Page, leadsTo } from '../columns/trail.ts';
import { Lens, Track } from '../glass/parts.tsx';
import { useAge } from '../../base/prices.ts';
import { Aged } from './aged.tsx';
import { PhoneCandles } from './candles.tsx';
import { Finger } from './finger.tsx';
import { useOpens, type Any } from './opens.ts';
import { contractOf } from '../columns/contract.ts';
import { apart, placeOf } from './place.ts';
import { RollPrice } from './roll.tsx';
import { DrawRow, STEPS, SPANS, Study, StudyMenu, setChoice, useChoice, type Choice, type Pen, type StudyStep } from './study-way.ts';
import { There, ThereActs, ThereSays, makeSpot, useSpot, type Spot } from './there.tsx';

/** Candles of one length, and beside them the ranges of time: one row says both. */
/** A long phone gives its chart more. Each strip under the prices comes on top of that. */
const HIGH = Math.round(Math.max(232, Math.min(310, Math.max(innerHeight, innerWidth) * 0.315))),
  STRIP = 58;
const NONE: Live<readonly Owned[]> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
const NO_BOARD: Live<import('../../plug/markets.ts').Board> = { read: () => ({ is: 'loading' }), watch: () => () => {} };
/** A button at the foot: its word, where it leads, and its look. */
type Act = [string, Any, string?];
/** How many buttons the bar at the foot holds at most: who owns the coin sells it there, and can go long or short there as everybody else. */
const PLACES = 4;
const coinOf = (x: Owned | undefined): string | null => (x ? `${x.market}|${x.stop?.trigger ?? ''}|${x.stopsRead}` : null);
export function PhoneCoin({ id, at }: { id: string; at: number }): JSX.Element {
  const a = useAsset(id),
    m = useMarket(a?.main),
    [spot] = useState(makeSpot),
    /** What lies behind the three dots. Opened while the page still reads, it stays as it was, so that nothing in it moves under the finger. */
    [more, turn] = useState<boolean | readonly Act[]>(false),
    open = useOpens(),
    plug = usePlug(),
    choice = useChoice(plug),
    page = useRef<HTMLDivElement>(null),
    /** The chart has the page to itself: they asked for it, or lay the phone on its side. */ [grown, grow] = useState(false),
    lies = useGlass(LIES),
    large = grown || lies,
    /** They draw on it, and the large chart has lent its pen. */ [draws, draw] = useState(false),
    [pen, lends] = useState<Pen | null>(null),
    /** The next tap on the chart says from which candle the replay starts. */ [picks, pick] = useState(false),
    rowId = a?.id ?? id;
  usePart(plug.daily?.board ?? NO_BOARD, (b) => {
    const r = b.rows[rowId];
    return r
      ? `${r.day}|${r.week}|${r.month}|${r.quarter}|${r.times}|${dayIn(r).closed}|${r.volume}|${r.usual}|${r.counts}|${r.range?.low}|${r.range?.high}`
      : '';
  });
  const row = known(plug.daily?.board?.read())?.rows[rowId],
    ofDays = useOfDays();
  const mine = usePart(plug.positions, (all) => {
      const x = all.find((y) => !!a?.markets.includes(y.market));
      return x
        ? `${x.market}|${x.side}|${x.stop?.trigger ?? ''}|${x.fired ? 'fired' : (x.guardsRead ?? '')}|${x.marginMode}|${x.targetFired?.left ?? ''}|${x.size}`
        : null;
    }),
    p = known(mine),
    blind = mine.is === 'unknown',
    unconnected = useUnconnected(),
    // Nobody is signed in: then nothing of theirs is missing here, and the line below says how to see it.
    visitor = useKnown(plug.who)?.as === 'visitor',
    // Then nothing of theirs is on its way: it waits for them, and the button that opens the wallet is behind these.
    shut = !!useStep('wallet');
  const coins = usePart(plug.owned ?? NONE, (all) => coinOf(all.find((x) => x.asset === a?.symbol))),
    coin = known(coins);
  const inTrading = usePart(plug.holdings, (all) =>
      all.some((x) => x.asset === a?.symbol && x.where === 'trading' && cmp(x.amount, '0') > 0),
    ),
    here = known(inTrading);
  const wallet = known(
    usePart(plug.holdings, (all) => all.some((x) => x.asset === a?.symbol && x.where === 'wallet' && cmp(x.amount, '0') > 0)),
  );
  const walletTrades = !!useTradesFromWallet(a?.symbol) && walletSells(plug, a?.symbol ?? ''),
    sells = Boolean((here && a?.own) || (wallet && plug.money?.sale) || walletTrades),
    stays = a ? staysInWallet(plug, a, known(plug.holdings.read()) ?? []) : null,
    sellable = Boolean(a?.own || plug.money?.sale),
    unlooked = useSellUnread(a?.symbol),
    // "Long" and "Short" stood in the bar while what they own couldn't be read. "Sell" then comes behind the dots, so that it takes no place of theirs.
    late = useOnce(unlooked && sellable && !sells && !shut && !visitor && mine.is !== 'loading' && !p, id);
  const lo = known(usePart(plug.quote(a?.main ?? ''), (x) => x.low24h)),
    hi = known(usePart(plug.quote(a?.main ?? ''), (x) => x.high24h)),
    day = usePart(plug.quote(a?.main ?? ''), (x) => x.change24h),
    aged = useAge(plug.quote(a?.main ?? ''));
  useLayoutEffect(() => {
    const sheet = page.current?.closest<HTMLElement>('.sh');
    if (!sheet || !large) return;
    sheet.dataset['large'] = '';
    if (page.current) page.current.scrollTop = 0;
    return () => {
      delete sheet.dataset['large'];
    };
  }, [large]);
  useEffect(() => {
    if (large) return;
    draw(false);
    pick(false);
  }, [large]);
  // Who turns the phone wants the chart they work on, with their lines to pull and what they drew: candles, and the range comes back with the phone upright.
  const ranged = useRef(false);
  const turned = useEffectEvent((): void => {
    if (lies && !choice.step) {
      ranged.current = true;
      setChoice(plug, { step: choice.last });
    } else if (!lies && ranged.current) {
      ranged.current = false;
      setChoice(plug, { step: null });
    }
  });
  // Only turning the phone does it: a range that is chosen while it lies there stays.
  useEffect(() => turned(), [lies]);
  // A touch anywhere else puts the further presses away.
  useEffect(() => {
    if (!more) return;
    const away_ = (e: PointerEvent): void => {
      if (!(e.target as Element | null)?.closest('.c-acts')) turn(false);
    };
    addEventListener('pointerdown', away_, true);
    return () => removeEventListener('pointerdown', away_, true);
  }, [more]);
  if (!a)
    return (
      <div className="sh-body">
        <div className="c-head">
          <b>{id}</b>
        </div>
        <Why what="This market" of={[plug.daily?.asset(id)]} none="This market isn’t traded here." />
      </div>
    );
  const [market, side, stop, guards, mode] = p ? p.split('|') : [],
    future = market ?? a.future,
    go = (page: Any): void => open(page, at),
    sure = (draft: Draft): Page => ({ k: 'sure', draft }),
    picked = (closed: number): void => {
      pick(false);
      replayFrom({ market: a.main, iv: choice.step ?? choice.last, at: closed });
    };
  const sell: Act[] = sells ? [['Sell', { k: 'sell', id: a.id }]] : [];
  // Who has a trade here already adds to that one or makes it smaller, in the place where it lies.
  const own: Act[] = [
    ...(a.own ? [['Buy', { k: 'swap', id: a.id, way: 'buy' }, market ? '' : 'main'] as [string, Page, string]] : []),
    ...(late && !market ? [] : sell),
    ...(future
      ? ([
          ['Long', { k: 'trade', id: a.id, market: future, side: 'long' }, a.own || market ? '' : 'main'],
          ['Short', { k: 'trade', id: a.id, market: future, side: 'short' }],
        ] as [string, Page, string?][])
      : []),
  ];
  const bar: Act[] = market
    ? [
        [
          stopAction(Boolean(stop), side as Side),
          { k: 'exit', id: a.id, market, what: 'stop' },
          /* bright only when it is certain that there is none */ stop || guards !== 'known' ? '' : 'main',
        ],
        // how much is said already: straight to the review, as from a row on Home and from what is typed
        ['Close half', sure({ do: 'close', market, share: '0.5', kind: 'market' }), 'half-size'],
        ['Close', sure({ do: 'close', market, share: '1', kind: 'market' }), 'close-all'],
      ]
    : own.slice(0, PLACES);
  // Which buttons stand here hangs on their trade and on whether they own the coin. Until both are read only those stand that keep their place.
  const unread = !shut && (mine.is === 'loading' || (!market && !late && inTrading.is === 'loading' && sellable)),
    acts = !unread ? bar : mine.is === 'loading' || !a.own ? [] : own.slice(0, 1),
    // As many as can come: a button that stands grows over an empty place, and never has to make room for another.
    free = unread ? (sellable ? PLACES : PLACES - 1) - acts.length : 0;
  // A coin they own can have a stop and a target too. Beside a trade in it they stand with what else there is.
  const [owned, held, read] = coin ? coin.split('|') : [],
    ends: Act[] = owned
      ? [
          [
            `${held ? 'Move' : 'Set'} ${market ? `stop loss of your ${a.symbol}` : 'stop loss'}`,
            { k: 'exit', id: a.id, market: owned, what: 'stop' },
            held || read !== 'known' || market ? '' : 'main',
          ],
          [market ? `Take profit · ${a.symbol}` : 'Take profit', { k: 'exit', id: a.id, market: owned, what: 'target' }],
        ]
      : [];
  const rest: Act[] = market
    ? [
        ...own,
        ['Close part', { k: 'close', id: a.id, market, share: '0.5' }],
        ['Take profit', { k: 'exit', id: a.id, market, what: 'target' }],
        ...ends,
        ...(mode === 'isolated' ? [['Margin', { k: 'margin', id: a.id, market }] as [string, Any]] : []),
        ['Reverse', sure({ do: 'flip', market })],
        ...(plug.shared ? [['Share', { k: 'share', market }] as [string, Page]] : []),
        ['Alert', { k: 'alert', id: a.id, market: a.main }],
      ]
    : [...ends, ...own.slice(unread ? acts.length : PLACES), ...(late ? sell : []), ['Alert', { k: 'alert', id: a.id, market: a.main }]];
  const cells: [string, string, string][] = [
    ['Week', ofDays(pct(row?.week, 1)), tone(row?.week, 3)],
    ['Month', ofDays(pct(row?.month, 1)), tone(row?.month, 3)],
    ['3 months', ofDays(pct(row?.quarter, 1)), tone(row?.quarter, 3)],
    ['Median daily move', ofDays(row?.usual ? `±${pct(row.usual, 1, false)}` : '–'), ''],
    [
      dayIn(row).closed === null ? 'Last 24h' : NY_CLOSE.replace('s', 'S'),
      ofDays(row?.times ? `${Number(row.times).toFixed(1)}× usual` : '–'),
      '',
    ],
    ['24h volume', row?.volume ? `$${short(row.volume)}` : '–', ''],
    ['From high', ofDays(row?.top ? pct(row.top.below, 0) : '–'), ''],
    ['Long $1,000', row?.carry ? `${cash(neg(row.carry), true)} a day` : '–', row?.carry ? tone(neg(row.carry)) : ''],
  ];
  return (
    <>
      <WarmUsual plug={plug} />
      <div className="sh-body" ref={page}>
        <div className="c-head">
          <span className="c-face">
            <Face of={a.symbol} share={a.group === 'stock'} />
          </span>
          <span className="c-name">
            <b>{a.name ?? a.symbol}</b>
            <small>
              {a.symbol}
              {contractOf(a, m?.kind, apart(plug, a))}
            </small>
          </span>
        </div>
        <div className="c-now">
          <strong>{day.is === 'unknown' ? 'No price right now' : <RollPrice id={a.main} />}</strong>
          <Aged
            id={a.main}
            told
            or={
              known(day) ? (
                <small>
                  <MovedIn live id={a.main} />
                </small>
              ) : null
            }
          />
          {!aged && lo && hi ? (
            <span>
              <small>{priced(m, lo)}</small>
              <Between id={a.main} />
              <small>{priced(m, hi)}</small>
            </span>
          ) : null}
        </div>
        <SpreadRows plug={plug} markets={a.markets} />
        <LateHere markets={a.markets} />
        <ScanHere markets={a.markets} />
        <ReadyHere markets={a.markets} review={(draft) => go(sure(draft))} />
        <Risk a={a} at={at} primary={market} />
        <div className="c-chart">
          <Picture
            a={a}
            market={future}
            choice={choice}
            spot={spot}
            height={large ? null : HIGH}
            go={go}
            lends={lends}
            picks={picks ? picked : null}
          />
          <Tools
            market={a.main}
            choice={choice}
            set={(next) => setChoice(plug, next)}
            grown={grown}
            grow={lies ? null : () => grow(!grown)}
            tell={() => go({ k: 'alert', id: a.id, market: a.main })}
            draw={
              large
                ? () => {
                    if (!choice.step) setChoice(plug, { step: choice.last });
                    draw(!draws);
                  }
                : null
            }
            draws={draws}
          />
        </div>
        {m ? <DateAhead plug={plug} m={m} /> : null}
        <There a={a} market={future} spot={spot} />
        <div className="spans">
          {picks ? (
            <>
              <p className="c-picks" role="status">
                Tap the last candle you want to see
              </p>
              <button type="button" onClick={() => pick(false)}>
                Cancel
              </button>
            </>
          ) : pen && (draws || pen.one || pen.writing) ? (
            <DrawRow
              pen={pen}
              done={() => draw(false)}
              tell={(since) => go({ k: 'alert', id: a.id, market: a.main, since, step: choice.step ?? choice.last })}
            />
          ) : (
            <Lengths choice={choice} set={(next) => setChoice(plug, next)} />
          )}
        </div>
        <dl className="cells">
          {cells.map(([w, v, t]) => (
            <div key={w} data-open={w === '24h volume' || w.startsWith('Long ') || undefined}>
              <dt>{w}</dt>
              <dd className={t}>{v}</dd>
            </div>
          ))}
        </dl>
        {market ? (
          <Mine a={a} market={market} go={go} />
        ) : blind && !visitor ? (
          <p className="words">
            {unconnected
              ? 'This wallet isn’t connected for trading, so an open trade can’t be seen here.'
              : 'Your trades can’t be read right now. One may be open here.'}
          </p>
        ) : null}
        {stays ? <p className="words">{stays}</p> : null}
        <Yours a={a} rows={40} />
        <CoinWalletLines coin={a.symbol} />
        <Moves a={a} said />
        <div className="sh-end tall" />
      </div>
      <div className="c-acts nodrag">
        {more ? (
          <div className="c-more float">
            {(more === true ? rest : more).map(([w, page, k]) => (
              <button
                key={w}
                type="button"
                className={k === 'main' ? '' : (k ?? '')}
                onClick={() => {
                  go(page);
                  turn(false);
                }}
              >
                {w}
              </button>
            ))}
            {plug.longAgo && future && a.main === future ? (
              <button
                type="button"
                onPointerDown={() => void PastRoom.near()}
                onClick={() => {
                  turn(false);
                  if (!choice.step) setChoice(plug, { step: choice.last });
                  draw(false);
                  grow(true);
                  pick(true);
                }}
              >
                Replay
              </button>
            ) : null}
          </div>
        ) : null}
        <div className="c-bar float">
          <ThereActs
            a={a}
            market={future}
            at={at}
            spot={spot}
            or={
              <>
                {acts.map(([w, page, k]) =>
                  market && k === 'half-size' ? (
                    <CloseHalf key={w} market={market} symbol={a.symbol} go={go} />
                  ) : (
                    <button key={w} type="button" aria-label={w} className={k ?? ''} onClick={() => go(page)}>
                      {w}
                    </button>
                  ),
                )}
                <Reads places={free} />
              </>
            }
          />
          <button
            type="button"
            className={`dots${more ? ' on' : ''}`}
            aria-label="More"
            aria-expanded={Boolean(more)}
            onClick={() => turn(!more && (unread || unlooked || coins.is === 'loading' ? rest : true))}
          >
            {more ? (
              <svg viewBox="0 0 16 16" aria-hidden>
                <path d="M4 4l8 8M12 4l-8 8" />
              </svg>
            ) : (
              <svg viewBox="0 0 16 16" aria-hidden>
                <path d="M3.500 8h.01M8 8h.01M12.500 8h.01" />
              </svg>
            )}
          </button>
        </div>
      </div>
    </>
  );
}
/** The chart with what is his on it, and the price he points at. Only this is drawn again while the finger moves. */
function Picture({
  a,
  market,
  choice,
  spot,
  height,
  go,
  lends,
  picks,
}: {
  a: Asset;
  market: string | null;
  choice: Choice;
  spot: Spot;
  /** Null: as high as the page lets it. */ height: number | null;
  go(page: Any): void;
  lends(pen: Pen | null): void;
  picks: ((closed: number) => void) | null;
}): JSX.Element {
  const m = useMarket(a.main),
    own = useMarks(a),
    at = useSpot(spot),
    marks = useMemo<readonly Mark[]>(() => (at ? [...own, { price: at, word: '', kind: 'new' }] : own), [own, at]),
    way = Study.useWay(choice.step !== null),
    { step, span } = choice;
  if (step) {
    const high = height === null ? null : height + choice.strips * STRIP;
    // Its place is there before it is, as high as it will be.
    if (!way.is || !m)
      return (
        <div className="finger study" style={high === null ? undefined : { height: high }}>
          <p className="st-none">
            {way.failed ? (
              <button type="button" className="press" onClick={way.again}>
                Open the chart again
              </button>
            ) : (
              'Reading prices…'
            )}
          </p>
        </div>
      );
    return (
      <way.is
        id={a.id}
        m={m}
        name={a.name ?? a.symbol}
        step={step}
        studies={choice.studies}
        volume={choice.volume}
        sessions={choice.sessions}
        own={own}
        spot={spot}
        at={at}
        height={high}
        says={<ThereSays a={a} market={market} spot={spot} />}
        go={go}
        lends={lends}
        picks={picks}
      />
    );
  }
  return (
    <Finger m={m} marks={marks} span={span} point={spot.set} says={<ThereSays a={a} market={market} spot={spot} />}>
      <PhoneCandles market={a.main} m={m} span={span} marks={marks} grip height={height ?? '100%'} />
    </Finger>
  );
}
const LIES = '(orientation: landscape) and (max-height: 520px)';
function useGlass(asked: string): boolean {
  return useSyncExternalStore(
    (f) => {
      const q = matchMedia(asked);
      q.addEventListener('change', f);
      return () => q.removeEventListener('change', f);
    },
    () => matchMedia(asked).matches,
  );
}
/** Candles of one length, or how far back. Standing there is room for one of the two, and a press brings the other; lying down both stand there by name. */
function Lengths({ choice, set }: { choice: Choice; set(next: Partial<Choice>): void }): JSX.Element {
  const both = useGlass(`${LIES} and (min-width: 760px)`),
    steps = (
      <Lens<StudyStep>
        of={STEPS}
        on={choice.step}
        set={(step) => set({ step })}
        near={() => void Study.near()}
        label="Candles of this length"
      />
    ),
    spans = <Lens<Span> of={SPANS} on={choice.step ? null : choice.span} set={(span) => set({ step: null, span })} label="How far back" />;
  return both ? (
    <>
      <span>Candles</span>
      {steps}
      <span>Range</span>
      {spans}
    </>
  ) : (
    <>
      {choice.step ? steps : spans}
      <button type="button" onPointerDown={() => void Study.near()} onClick={() => set({ step: choice.step ? null : choice.last })}>
        {choice.step ? 'Range' : 'Candles'}
      </button>
    </>
  );
}
/** Over the corner of the chart: tell me at a price, the indicators, and the chart alone. */
export function Tools({
  market,
  choice,
  set,
  grown,
  grow,
  tell,
  draw,
  draws,
}: {
  market: MarketId;
  choice: Choice;
  set(next: Partial<Choice>): void;
  grown: boolean;
  /** Null: the phone lies on its side, and standing it up is the way back. */ grow: (() => void) | null;
  tell(): void;
  /** Null: the chart is small, and a finger on it moves the page. */ draw: (() => void) | null;
  draws: boolean;
}): JSX.Element {
  const [open, turn] = useState(false);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent): void => {
      if (!(e.target as Element | null)?.closest('.st-menu, .c-tools')) turn(false);
    };
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      turn(false);
    };
    addEventListener('pointerdown', away, true);
    addEventListener('keydown', key, true);
    return () => {
      removeEventListener('pointerdown', away, true);
      removeEventListener('keydown', key, true);
    };
  }, [open]);
  return (
    <>
      <div className="c-tools">
        {draw ? (
          <button
            type="button"
            aria-label="Draw"
            aria-pressed={draws}
            className={draws ? 'on' : ''}
            onPointerDown={() => DrawRow.near()}
            onClick={draw}
          >
            <svg viewBox="0 0 16 16" aria-hidden>
              <path d="M3 13l.7-3L11 2.700 13.300 5 6 12.300zM9.500 4.200l2.300 2.300" />
            </svg>
          </button>
        ) : null}
        <button type="button" aria-label="Set price alert" onClick={tell}>
          <Sign of="bell" />
        </button>
        <button
          type="button"
          aria-label="Indicators"
          aria-expanded={open}
          className={choice.step && choice.studies.length ? 'on' : ''}
          onPointerDown={() => {
            Study.near();
          }}
          onClick={() => {
            // An indicator stands on candles of one length. From a range it goes back to theirs first, with the ones they have: what the list shows is what is drawn.
            if (!open && !choice.step) set({ step: choice.last });
            turn(!open);
          }}
        >
          <svg viewBox="0 0 16 16" aria-hidden>
            <path d="M2 11.500c2.500 0 2.500-7 5-7s2.500 5 4.500 5 1.500-3 2.500-3M2 14h12" />
          </svg>
        </button>
        {grow ? (
          <button
            type="button"
            aria-label={grown ? 'Make the chart small' : 'Make the chart large'}
            onClick={() => {
              turn(false);
              grow();
            }}
          >
            <svg viewBox="0 0 16 16" aria-hidden>
              <path
                d={grown ? 'M7 3v4H3M9 13V9h4M7 7L2.500 2.500M9 9l4.500 4.500' : 'M9.500 3H13v3.500M6.500 13H3V9.500M13 3L9 7M3 13l4-4'}
              />
            </svg>
          </button>
        ) : null}
      </div>
      {open ? <StudyMenu market={market} choice={choice} set={set} /> : null}
    </>
  );
}
/** What may go wrong with his trade here, in words, and the one press that makes it smaller. Nothing is sent before its review. */
function Risk({ a, at, primary }: { a: Asset; at: number; primary: string | undefined }): JSX.Element | null {
  const plug = usePlug(),
    { leave } = useLeft(plug),
    open = useOpens(),
    all = coinRisks(plug, a.markets, useKnown(plug.positions), useKnown(plug.dangers) ?? []);
  if (!all.length) return null;
  return (
    <>
      {groupReasons(all, primary).map(({ key, reasons, fix: f }) => {
        const d = reasons[0]!;
        const other = f?.do === 'close' && f.share === '0.5' ? halfOf(plug, f.market, a.symbol) : null;
        const dismiss = reasons.filter(mayLeave);
        return (
          <div key={key} className="risk">
            <Sign of="warn" />
            <p>
              {reasons.map((reason) => (
                <span key={reason.kind}>{plain(reason.words)}</span>
              ))}
            </p>
            {f ? (
              <button type="button" onClick={() => open(leadsTo(plug, d.market!, f).page, at)}>
                {f.do === 'close'
                  ? other
                    ? 'Close ' + other.amount
                    : 'Make it smaller'
                  : f.do === 'protect'
                    ? leadsTo(plug, d.market!, f).covers
                      ? 'Cover it'
                      : stopAction(true, positionsWithExits(plug.positions.read())?.find((x) => x.market === d.market)?.side)
                    : 'Repair it'}
              </button>
            ) : null}
            {dismiss.length ? (
              <button type="button" className="quiet" onClick={() => dismiss.forEach((reason) => leave(reason))}>
                {dismiss.length === 1 ? 'Leave it' : 'Leave these'}
              </button>
            ) : null}
          </div>
        );
      })}
    </>
  );
}
/** Once the page is pushed up its name and its price stay in sight, beside the button that closes it. */
export function CoinSlim({ id }: { id: string }): JSX.Element | null {
  const a = useAsset(id),
    m = useMarket(a?.main);
  if (!a) return null;
  return (
    <>
      <Face of={a.symbol} share={a.group === 'stock'} />
      <b>{a.name ?? a.symbol}</b>
      <span data-open>
        {m?.quote === 'USDC' ? '$' : ''}
        <Price live id={a.main} />
      </span>
      <Aged
        id={a.main}
        or={
          <small>
            <Moved live id={a.main} />
          </small>
        }
      />
    </>
  );
}
/** Where the price stands between the lowest and the highest of the day. */
function Between({ id }: { id: string }): JSX.Element {
  const at = known(
    usePart(usePlug().quote(id), (q) => {
      const lo = Number(q.low24h),
        hi = Number(q.high24h);
      return hi > lo ? Math.round(Math.max(0, Math.min(1, (toPixel(q.mark) - lo) / (hi - lo))) * 1000) / 10 : null;
    }),
  );
  return <i className="day">{at === null ? null : <b style={{ left: `${at}%` }} />}</i>;
}
export function Mine({ a, market, go }: { a: Asset; market: string; go(page: Any): void }): JSX.Element | null {
  const plug = usePlug(),
    m = useMarket(market),
    p = positionsWithExits(useLive(plug.positions))?.find((x) => x.market === market);
  if (!p) return null;
  const c = currentStop(p),
    part = c.is === 'part' ? shareCovered(c, p.size) : null;
  const end = (what: 'stop' | 'target', name: string, e: Exit | null): JSX.Element => (
    <button type="button" onClick={() => go({ k: 'exit', id: a.id, market, what })}>
      {what === 'stop' && c.is === 'late' ? (
        <b className="warn">{lateSays(p)}</b>
      ) : what === 'stop' && c.is === 'unsure' ? (
        <b className="warn">
          {stopCap(p.side)} {c.why === 'server' ? 'on our server' : 'may not hold'}
        </b>
      ) : what === 'stop' && c.is === 'fired' ? (
        <b className="warn">{stopCap(p.side)} fired</b>
      ) : what === 'target' && !e && p.targetFired ? (
        'Take profit fired'
      ) : p.guardsRead !== 'known' ? (
        p.guardsRead === 'old' && e ? (
          `${name} ${priced(m, e.trigger)}, not checked`
        ) : (
          `${name} not read`
        )
      ) : e ? (
        <>
          {name}{' '}
          {several(p, what) ? (
            `first at ${priced(m, e.trigger)}`
          ) : (
            <b className={tone(atExit(e))}>{atExit(e) === null ? priced(m, e.trigger) : makes(atExit(e))}</b>
          )}
          {e.ahead && !several(p, what) ? ' from now' : ''}
          {e.trail && !several(p, what) ? `, follows by ${trailShown(e.trail, (x) => priced(m, x))}` : ''}
          {part && what === 'stop' ? <b className="warn">, for {part} of it</b> : null}
        </>
      ) : what === 'stop' ? (
        stopAction(false, p.side)
      ) : (
        'Set take profit'
      )}
      <Sign of="go" />
    </button>
  );
  return (
    <div className={p.guardsRead !== 'known' ? 'own-trade unread' : 'own-trade'}>
      <div>
        <b>
          <span className={p.side}>{p.side === 'long' ? 'Long' : 'Short'}</span> {p.leverage}× {placeOf(plug, a, market)}
        </b>
        <span>
          <strong className={tone(madeInCents(p))}>{cash(madeInCents(p), true)}</strong>
          <small className={tone(p.share, 3)}>{pct(p.share, 1)}</small>
        </span>
      </div>
      <Track id={market} />
      <p>
        {end('stop', stopCap(p.side), p.stop)}
        {end('target', 'Take profit', p.target)}
      </p>
    </div>
  );
}
