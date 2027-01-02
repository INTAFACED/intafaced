/**
 * Everything you have, and the line that runs through it. Left of now it is a time, right of now a move of every price at once. The other panes
 * follow it: they say what was then, or what would be.
 */
import { someRead } from '../../base/known.ts';
import { useCopiedAt } from '../first/reading.tsx';
import { useContext, useEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { isWithout } from '../../base/fired.ts';
import { metNoun, stopNoun } from '../../base/stop-words.ts';
import { kindOf } from '../../base/also.ts';
import { ifClosed } from '../../base/at-price.ts';
import { useBlank } from '../../base/blank.ts';
import { add, sign, sub, toPixel } from '../../base/dec.ts';
import { exactGain, shareOf } from '../../base/made.ts';
import { usePart } from '../../base/use-live.ts';
import { hasApart, isPartTotal, totalOf } from '../../base/total.ts';
import type { Dec, Plug, Point } from '../../plug.ts';
import { HouseIs, everyTrade, marketsBy, seenOf, usePlug, useSize } from '../columns/kit.tsx';
import { cash, pct, priced, tone } from '../columns/figure.ts';
import { SOME, Unread, Why, useCounted, useGap, useHad, useLeftOut, useNoLine, useUnread, usePartOnly, useWhy } from '../columns/state.tsx';
import { ShutWallet, useShut } from '../columns/shut.tsx';
import { useAt, useHead, type Times } from '../columns/times.tsx';
import { known } from '../columns/trail.ts';
import { dollars } from '../sheet/figures.ts';
import { REACH, rangeOf, spanOf, stamp, dayWord, timeWord, type Moment, type Span } from '../sheet/moment.ts';
import { ifEach, readNow, uncountedWords, useAhead } from '../sheet/rows.ts';
import {
  besideOf,
  FOOT,
  GAP,
  TOP,
  drawLeft,
  drawRight,
  even,
  exposureOf,
  gutOf,
  pen,
  scaleOf,
  wrapped,
  type Mark,
  type Scale,
} from './hero-ink.ts';
import type { Bend } from './gains.ts';
import { useLean } from './lean.ts';
import { Lens } from './parts.tsx';
import { fits, useGain, useSpans } from './reach.ts';
import { tint, useLook } from './tone.ts';
import { useWould } from './would-is.ts';
import { useKept, useOn, useOnLayout } from '../columns/kept.ts';
import { useScenario, PriceTotal } from '../first/scenario.tsx';
import { useAdded, useOutside, type Crossed } from '../columns/outside.ts';

export const SPANS: readonly (readonly [Span, string])[] = [
  ['day', 'Day'],
  ['week', 'Week'],
  ['month', 'Month'],
  ['quarter', '3 months'],
  ['year', 'Year'],
];
/** Beside the right half stand the dollars it goes by. */
const END = 60;

/** `instead`: what stands in the place of the line, for somebody who has no past yet. */
export function Hero({ children, instead }: { children?: React.ReactNode; instead?: React.ReactNode }): JSX.Element {
  const s = useScenario();
  const times = useContext(HouseIs).times!,
    span = useSyncExternalStore(times.line.watch, () => times.line.span),
    spans = useSpans(SPANS);
  return (
    <>
      <header className="hero-head">
        {s ? <PriceTotal /> : <Total span={span} line={!instead} />}
        {s ? null : children}
        {/* It keeps the room of all five, so that what stands beside it never moves under a finger when the past is read. */}
        {instead && !s ? null : (
          <div className="reach-room">
            <Lens of={spans} on={span} set={(s) => times.line.reach(s)} label="How far back" />
          </div>
        )}
      </header>
      {instead && !s ? instead : <Line times={times} span={span} />}
    </>
  );
}
/** The one figure that changes with every price. It draws alone. `line`: the line of the past has its place under it. */
function Total({ span, line }: { span: Span; line: boolean }): JSX.Element {
  const plug = usePlug(),
    seen = seenOf(plug),
    k = usePart(seen.account, totalOf),
    whole_ = known(usePart(seen.account, (a) => a.everything !== undefined)),
    part = usePartOnly(),
    has = 'value' in k && !part ? k.value : null,
    at = useHead(),
    then = useWould((t) => t.total),
    why = useWhy('Your account', plug.account, plug.holdings),
    left = useLeftOut(),
    unread = useUnread(),
    out = whole_ === false ? null : left,
    had = useHad(),
    gap = useGap(plug.account),
    copied = useCopiedAt() !== null,
    shut = useShut(plug),
    // The line leaves out its newest point, which is now, and needs two more.
    added = useAdded(line ? { range: rangeOf(span), least: 3 } : undefined),
    [whole, cents] = (has === null ? gap : cash(then ? add(has, then) : has)).split('.');
  return (
    <div className="hero-sum">
      <h2>
        {then
          ? 'You would have'
          : at
            ? at.word
            : whole_ === false && !part
              ? 'In your trading account'
              : (had ?? out)
                ? (had ?? SOME)
                : copied
                  ? 'Value of your copy'
                  : 'Everything you have'}
      </h2>
      <strong>
        {at && !then ? (
          at.figure
        ) : (
          <>
            {whole}
            {cents ? <i>{`.${cents}`}</i> : null}
          </>
        )}
      </strong>
      <p>
        {then && has ? (
          <span>now {cash(has)}</span>
        ) : at ? (
          <span className={at.tone}>{at.more}</span>
        ) : shut ? (
          <ShutWallet next={shut} />
        ) : had || (why ?? out) ? (
          why === null && unread.length > 1 && out ? (
            <Unread all={unread} />
          ) : (
            <span>{why ?? out}</span>
          )
        ) : (
          <>
            <Gain span="day" />
            {span === 'day' ? null : (
              <span className="later">
                <Gain span={span} />
              </span>
            )}
            {added ? <span>{added}</span> : null}
          </>
        )}
      </p>
    </div>
  );
}
/** The last 24 hours always stand beside the sum. What the line shows comes after it. Where prices of that time are missing it says so: a figure without them would be a guess. */
function Gain({ span }: { span: Span }): JSX.Element {
  const { did, share, word, why, checking, late } = useGain(span);
  // the longer span is counted from the same moment then, and says nothing more
  if (late && span !== 'day') return <> </>;
  return did ? (
    <>
      <span className={tone(did)}>{cash(did, true)}</span>
      {share ? <span className={tone(did)}>{pct(share)}</span> : null}
      <span>{word}</span>
    </>
  ) : checking ? (
    span === 'day' ? (
      <span>Checking… –</span>
    ) : (
      <> </>
    )
  ) : late ? (
    <span>– {word}</span>
  ) : why ? (
    // the reason is a whole sentence: it stands in "In the last 24 hours" beside this, and in the line's own place where there is none
    <span>{`What it made ${word} isn’t known`}</span>
  ) : (
    <> </>
  );
}
const words = (all: readonly string[]): string => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : (all[0] ?? ''));

function Line({ times, span }: { times: Times; span: Span }): JSX.Element {
  const scenario = useScenario(),
    only = scenario?.only;
  const plug = usePlug(),
    [box, { w, h }] = useSize<HTMLDivElement>(),
    ink = useRef<HTMLCanvasElement>(null),
    worth = plug.worth(rangeOf(span), 'everything'),
    out = useLeftOut(),
    noLine = useNoLine('Your chart starts today'),
    said = known(usePart(plug.change(rangeOf(span), 'everything'), (c) => c.note ?? '')),
    // what couldn't be read stands under the sum already
    note = out
      ? said
          ?.split(/(?<=\.) /)
          .filter((x) => !x.endsWith('so it isn’t counted here.'))
          .join(' ')
      : said,
    news = usePart(worth, (p) => `${p.length}|${p[0]?.t}|${p.at(-2)?.t}|${p.at(-2)?.v}`),
    points = useKept([worth, 'value' in news && news.value], () => known(worth.read())),
    [hot, setHot] = useState(false);
  // The picture is drawn again when its last point would stand half a px higher or lower. A smaller change nobody sees, and prices bring four of them a second.
  const step = useRef(4),
    stood = useRef<number | null>(null),
    k = usePart(seenOf(plug).account, (a) => {
      const amount = totalOf(a);
      if (amount === null) return null;
      const v = toPixel(amount);
      return stood.current !== null && Math.abs(v - stood.current) < step.current ? stood.current : (stood.current = v);
    }),
    total = 'value' in k ? k.value : null,
    isPart = known(usePart(seenOf(plug).account, isPartTotal)) === true,
    /** What a move makes is worked out for the open wallet alone. */ apart = known(usePart(seenOf(plug).account, hasApart)) === true;
  // What a move of every price would make is worked out again when something was traded, or when prices went a twentieth of a percent.
  const own = usePart(plug.positions, (p) =>
      p.map((x) => x.market + x.side + x.size + (x.stop?.trigger ?? '') + (x.target?.trigger ?? '')).join(),
    ),
    lie = usePart(seenOf(plug).holdings, (h) => h.map((x) => x.asset + (x.asset === 'USDC' ? '' : x.amount)).join()),
    base = useRef(0),
    counted = useCounted();
  if (total !== null && Math.abs(total / (base.current || 1) - 1) > 0.0005) base.current = total;
  // Who has been here for five weeks sees five weeks across the whole picture, not a tenth of a year.
  const ms = useMemo(() => fits(points, spanOf(span).ms), [points, span]),
    m = useSyncExternalStore(times.line.watch, () => times.line.moment),
    then = Math.round(w * (w > 1500 ? 0.68 : 0.64)),
    bottom = h - FOOT,
    scale = useRef<Scale | null>(null),
    shape = useRef(0);
  // The last of them is now, and that one comes from the total. The rest stand in one step through the whole picture.
  const past = useMemo<readonly Point[]>(() => {
      const from = Date.now() - ms,
        all = points ?? [];
      return even(
        all.slice(0, -1).filter((p) => p.t >= from && p.v > 0),
        ms / 400,
      );
    }, [points, ms]),
    // While a place is missing in the total, the line and its scale end at the last point that counted everything.
    open = total !== null && isPart && past.length > 1,
    end = open ? past.at(-1)!.v : total,
    most = past.reduce((x, p) => Math.max(x, p.v), end ?? 0),
    gut = w > 420 ? gutOf(most, end ?? 0, h) : 0;
  // Money that came in or went out, and the trades that ended.
  const came = useOutside(),
    over = usePart(everyTrade(plug) ?? NONE, (l) => `${l.length}|${l[0]?.id}`),
    marks = useKept([came, 'value' in over && over.value, plug], () => marksOf(plug, came));
  const x0 = then + GAP,
    x1 = w - END,
    xOf = (x: Moment): number =>
      x.is === 'now'
        ? then
        : x.is === 'then'
          ? gut + Math.max(0, 1 - (Date.now() - x.t) / ms) * (then - gut)
          : x0 + ((x.move + REACH) / (2 * REACH)) * (x1 - x0);
  // On the left the hand stands on a moment that is known, on the right on a tenth of a percent.
  const momentAt = (x: number): Moment => {
    if (x >= x0)
      return { is: 'if', move: Math.max(-REACH, Math.min(REACH, Math.round((((x - x0) / (x1 - x0)) * 2 * REACH - REACH) * 1000) / 1000)) };
    if (x >= then - 3 || !past.length) return { is: 'now' };
    const t = Date.now() - ms * (1 - Math.max(0, x - gut) / (then - gut));
    let i = 0,
      j = past.length - 1;
    while (i < j) {
      const c = (i + j) >> 1;
      if (past[c]!.t < t) i = c + 1;
      else j = c;
    }
    const a = past[i - 1],
      b = past[i]!;
    return { is: 'then', t: a && t - a.t < b.t - t ? a.t : b.t };
  };
  // What is typed at the top bends the right side. It flows there and back, and the line of now stays behind it as a thread.
  const { lean, turn } = useLean(useWould((t) => t.bend)),
    leans = (move: number): number => {
      const i = ((move + REACH) / (2 * REACH)) * 40,
        a = Math.floor(i);
      return lean(a) + (lean(Math.min(40, a + 1)) - lean(a)) * (i - a);
    };
  // One step for each percent, and one on both sides of every stop and target: there the line bends, and nowhere else.
  // It doesn't wait for its size: a Home that is built behind the desk then has its sums before anybody goes there.
  const sure = total !== null && counted === 'all',
    right = useAhead(
      { plug, only, on: sure, now: m.is === 'if' },
      [base.current, 'value' in own && own.value, 'value' in lie && lie.value, points],
      (n) => {
        const positions = [...n.positions.values()].filter((p) => !only || only.markets.includes(p.market)),
          coins = [...n.coins.values()].some((c) => (!only || c.asset === only.symbol) && sign(c.amount) !== 0),
          stops = positions.flatMap((p) =>
            (
              [
                [p.stop, false],
                [p.target, true],
              ] as const
            ).flatMap(([e, good]) => {
              const v = e ? toPixel(e.trigger) / toPixel(p.mark) - 1 : 9;
              return Math.abs(v) <= REACH ? [{ move: v, good }] : [];
            }),
          ),
          // A coin that is owned bends it where its stop or its order waits.
          waits = n.lying
            .filter((c) => !only || c.asset === only.symbol)
            .flatMap((c) => {
              const now = c.price ? toPixel(c.price) : 0;
              return now
                ? (c.waits ?? []).map((x) => ({ move: toPixel(x.price) / now - 1, good: x.what === 'sell', buys: x.what === 'buy' }))
                : [];
            }),
          met = [...stops, ...waits.filter((x) => !x.buys && Math.abs(x.move) <= REACH)],
          at = [
            ...Array.from({ length: 41 }, (_, i) => -REACH + (i / 40) * 2 * REACH),
            ...[...stops, ...waits].flatMap((q) => [q.move - 0.0002, q.move + 0.0002]),
          ]
            .filter((v) => Math.abs(v) <= REACH + 1e-9)
            .sort((a, b) => a - b);
        return {
          exposure: only && !positions.length && !coins ? 'small' : exposureOf(positions, coins),
          stops: met,
          flat: ifEach(plug, n, at, only).map(({ move, change }): Bend => ({ move, change })),
        } as const;
      },
    );
  const l = useLook(),
    [inked, setInked] = useState(false);
  useEffect(() => {
    void document.fonts?.load('500 11px Glass').then(() => setInked(true));
  }, []);
  // Who came yesterday sees yesterday, not an empty week.
  const fresh = useRef(false);
  useOn([points], () => {
    const first = points?.find((p) => p.v > 0);
    if (fresh.current || !first) return;
    fresh.current = true;
    if (span === 'week' && first.t > Date.now() - 1.6 * 86_400_000) times.line.reach('day');
  });
  const blank = useBlank(ink);
  const [, settle] = useReducer((n: number) => n + 1, 0);
  useOnLayout([w, h, end, open, past, plug, devicePixelRatio, inked, right, sure, counted, turn, l, marks, gut, note, blank], () => {
    const cv = ink.current;
    if (!cv || !w || h < 60 || end === null) return;
    const k = devicePixelRatio || 1,
      W = Math.round(w * k),
      H = Math.round(h * k);
    if (cv.width !== W) cv.width = W;
    if (cv.height !== H) cv.height = H;
    const g = cv.getContext('2d')!;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, w, h);
    (g as { fontVariantNumeric?: string }).fontVariantNumeric = 'tabular-nums';
    // The highest value is written over the line, and the sentence above it has one row or two.
    g.font = '500 11px Glass, sans-serif';
    const down = note && past.length > 1 ? wrapped(g, note, then - gut - 20).length * 14 - 8 : 0;
    const flat = right?.flat ?? [],
      bent = flat.map((x) => ({ move: x.move, change: x.change + leans(x.move) })),
      leaning = bent.some((x, i) => Math.abs(x.change - flat[i]!.change) > 0.5),
      was = scale.current,
      s = (scale.current = scaleOf(past, end, leaning ? [...bent, ...flat] : flat, h, down)),
      p = pen(g, k, h),
      now = Date.now();
    step.current = Math.max(0.01, ((s.hi - s.lo) / Math.max(1, bottom - TOP - 8)) * 0.5);
    drawLeft(p, { pts: past, from: now - ms, now, gut, nowX: then, open, marks }, s, end);
    if (right) drawRight(p, { exposure: right.exposure, flat, bent: leaning ? bent : null, stops: right.stops, x0, x1, edge: w }, s);
    else if (!sure) {
      g.font = '500 11px Glass, sans-serif';
      g.textAlign = 'left';
      g.fillStyle = tint('t3', 0.58);
      wrapped(g, uncountedWords(plug), x1 - x0).forEach((line, i) => g.fillText(line, x0, s.mid - 12 + i * 15));
    }
    shape.current++;
    // The dot was placed on the scale before this one: in a window of another size it would stand off its line until something moves.
    if (!was || Math.abs(was.y(end) - s.y(end)) > 0.25 || Math.abs(was.yr(0) - s.yr(0)) > 0.25 || (m.is === 'if' && was.far !== s.far))
      settle();
  });
  const x = xOf(m),
    stand = useAt((t) => String(t.whole() ?? '')),
    s = scale.current,
    dotY = !s
      ? 0
      : m.is === 'then' && stand
        ? s.y(Number(stand))
        : m.is === 'if'
          ? s.yr(scenario ? toPixel(scenario.result?.answer.change ?? '0') : (times.ahead?.change ?? 0) + leans(m.move))
          : end === null
            ? 0
            : s.y(end),
    side = m.is === 'if' ? (m.move > 0 ? 'left' : 'right') : x > then - 250 ? 'left' : 'right';
  const put = (e: React.PointerEvent, held?: boolean): void => {
      // A drag can outlast the page it began on.
      const r = box.current?.getBoundingClientRect();
      if (!r) return;
      const z = r.width / (w || 1);
      times.put(momentAt((e.clientX - r.left) / z), held);
    },
    drag = useRef(false);
  useEffect(() => {
    const up = (): void => {
      drag.current = false;
    };
    addEventListener('pointerup', up);
    return () => removeEventListener('pointerup', up);
  }, []);
  return (
    <div
      className="line"
      ref={box}
      data-is={m.is}
      data-row="line"
      tabIndex={scenario ? -1 : 0}
      role="slider"
      aria-label="The time, or a move of every price"
      aria-valuetext={times.word(m) || 'Now'}
      aria-valuenow={0}
      onPointerDown={(e) => {
        drag.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        put(e, true);
      }}
      onPointerMove={(e) => {
        setHot(true);
        if (drag.current || !times.line.held) put(e, drag.current || undefined);
      }}
      onPointerLeave={() => {
        setHot(false);
        if (!times.line.held) times.line.now();
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          e.stopPropagation();
          times.step(e.key === 'ArrowLeft' ? -1 : 1, e.shiftKey);
        }
      }}
    >
      <canvas ref={ink} />
      {w && total !== null && past.length < 2 ? (
        <div className="line-why" style={{ left: gut, width: then - gut - 20 }}>
          <Why what="What it was worth" of={[worth]} none={`${noLine}.`} />
        </div>
      ) : null}
      {w && total !== null ? (
        <>
          {note && past.length > 1 ? (
            <span className="line-word" style={{ left: gut, maxWidth: then - gut - 20 }}>
              {note}
            </span>
          ) : null}
          <span className="line-word line-if" style={{ left: x0 }}>
            {only ? `If only ${only.symbol} moves, before fees` : 'If every price moves, before fees'}
            {apart ? ' · open wallet only' : null}
          </span>
          {/* A typed question without an answer has no point on the line: at "no change" it would say that it costs nothing. */}
          {scenario && !scenario.result ? null : (
            <>
              <i className={`line-rule${hot || m.is !== 'now' ? ' on' : ''}`} style={{ transform: `translateX(${x}px)`, height: bottom }} />
              {open && m.is === 'now' ? null : <i className="line-dot" style={{ transform: `translate(${x}px,${dotY}px)` }} />}
            </>
          )}
          {m.is === 'now' || scenario ? null : (
            <Told
              span={span}
              since={past[0]?.t ?? 0}
              near={(12 / Math.max(1, then - gut)) * ms}
              x={x}
              w={w}
              side={side}
              style={dotY < (TOP + bottom) / 2 ? { bottom: FOOT + 6 } : { top: TOP - 8 }}
            />
          )}
        </>
      ) : null}
    </div>
  );
}
const NONE = { read: () => ({ is: 'loading' as const }), watch: () => () => {} };
/** Money that came in or went out, and what each trade that ended had made. */
function marksOf(plug: Plug, came: readonly Crossed[]): readonly Mark[] {
  const out: Mark[] = [];
  for (const { at, amount, out: went } of came) out.push({ t: at, amount, out: went, is: 'money' });
  for (const t of someRead(everyTrade(plug)?.read())) out.push({ t: t.closedAt, v: Number(t.result), is: 'trade' });
  return out;
}
/** What the hand stands on, exactly: when, how much, how far that was from the start of the picture, and what made it. On the right: what the move would make, and which stops and targets it reaches at which price. */
function Told({
  span,
  since,
  near,
  x,
  w,
  side,
  style,
}: {
  span: Span;
  /** Where the picture begins. */ since: number;
  /** So close to a trade that ended, its name belongs here too. */ near: number;
  /** Where the hand stands, and how wide the picture is. */ x: number;
  w: number;
  side: 'left' | 'right';
  style: React.CSSProperties;
}): JSX.Element | null {
  const box = useRef<HTMLDivElement>(null),
    [wide, measure] = useState(0),
    plug = usePlug(),
    s = useAt((t) => {
      const at = t.at,
        line = (name: string, v: Dec | null, what = '', c = v ? tone(v) : ''): string =>
          [name, what, v === null ? '' : cash(v, true), c].join('~');
      if (at.is === 'then') {
        const u = t.until(),
          whole = t.whole(),
          made = u && exactGain(u),
          share = u ? shareOf(u) : null;
        if (!u || made === null)
          return [
            [stamp(at.t, span), whole === null ? 'Not known' : dollars(whole, 0), '', ''].join('~'),
            ['Some prices before it are missing', '', '', 'dim'].join('~'),
          ].join('|');
        const ended = (known(everyTrade(plug)?.read()) ?? [])
          .filter((x) => Math.abs(x.closedAt - at.t) < near)
          .sort((a, b) => Math.abs(a.closedAt - at.t) - Math.abs(b.closedAt - at.t))
          .slice(0, 3);
        return [
          [stamp(at.t, span), cash(u.to), '', ''].join('~'),
          line(`Since ${span === 'day' ? timeWord(since) : dayWord(since)}`, made, share ? pct(share) : ''),
          ...(
            [
              ['Coins', u.coins],
              ['Trades', u.trading],
              ['Funding', u.funding],
              ['Fees', u.fees],
            ] as const
          ).flatMap(([n, v]) => (sign(v) ? [line(n, v)] : [])),
          ...(sign(u.deposits) ? [line('Added', u.deposits, '', '')] : []),
          ...(sign(u.withdrawals) ? [line('Taken out', u.withdrawals, '', '')] : []),
          ...ended.map((x) => line(`${marketsBy(plug).get(x.market)?.base ?? x.market} ended`, x.result)),
        ].join('|');
      }
      const i = t.ahead;
      if (!i || at.is !== 'if') return null;
      const n = readNow(plug),
        name = (id: string): string => n.markets.get(id)?.base ?? id;
      const far = (id: string, e: string | null): number => {
          const p = n.positions.get(id),
            v = e === 'stop' ? p?.stop?.trigger : e === 'target' ? p?.target?.trigger : p?.liquidation;
          return p && v ? Math.abs(toPixel(v) / toPixel(p.mark) - 1 - at.move) : 9;
        },
        hit = i.ends.filter((e) => e.ends).sort((a, b) => far(a.market, a.ends) - far(b.market, b.ends)),
        bareRows = [...n.positions.values()].filter(
          (q) => isWithout(q) && (q.side === 'long') === at.move < 0 && Math.abs(at.move) > 0.0005,
        ),
        bare = bareRows.map((q) => name(q.market)),
        bareWord = 'stop loss';
      return [
        [`${pct(at.move.toFixed(4), 1)} before fees`, `${dollars(i.change, 0, true)}`, '', tone(String(i.change))].join('~'),
        ...hit.slice(0, 5).map((e) => {
          const p = n.positions.get(e.market),
            at_ = e.ends === 'stop' ? p?.stop?.trigger : e.ends === 'target' ? p?.target?.trigger : e.price,
            endWord = e.ends === 'liquidation' ? 'liquidated' : metNoun(e.ends!, p?.side);
          return line(`${name(e.market)} ${endWord} ${at_ ? priced(marketsBy(plug).get(e.market) ?? null, at_) : ''}`, ifClosed(e));
        }),
        ...i.opened.map((o) =>
          o.profit === null
            ? `${name(o.market)}, the waiting order isn’t counted~~~dim`
            : line(
                `${name(o.market)} ${o.met.map((x) => `${metNoun(x.what)} ${priced(marketsBy(plug).get(o.market) ?? null, x.price)}`).join(', ')}`,
                o.profit,
              ),
        ),
        ...i.own.flatMap((c) => {
          const m = c.market ? (marketsBy(plug).get(c.market) ?? null) : null,
            last = c.met.at(-1)!;
          return c.ends
            ? [line(`${c.asset} you own, ${metNoun(c.ends, 'coin')} ${priced(m, last.price)}`, c.change)]
            : c.met.slice(0, 2).map((x) => `${c.asset} coin, ${metNoun(x.what, 'coin')} ${priced(m, x.price)} fills~~~`);
        }),
        ...i.stopped.map((x) =>
          line(
            `Your ${kindOf(x)}’s ${x.coin} ${stopNoun(x.side)} ${priced(marketsBy(plug).get(`${x.coin}-PERP`) ?? null, x.at)}`,
            sub('0', x.loss),
          ),
        ),
        ...(hit.length > 5 ? [[`${hit.length - 5} more end`, '', '', 'dim'].join('~')] : []),
        ...(i.unsure ? [['Liquidation can’t be ruled out', '', '', ''].join('~')] : []),
        ...(i.worst != null ? [['At worst', dollars(i.worst, 0, true), '', tone(String(i.worst))].join('~')] : []),
        ...(bare.length ? [[`${words(bare)} ${bare.length > 1 ? 'have' : 'has'} no ${bareWord}`, '', '', 'dim'].join('~')] : []),
      ].join('|');
    });
  useOnLayout([s], () => measure(box.current?.offsetWidth ?? 0));
  if (!s) return null;
  return (
    <div className="line-told" ref={box} style={{ ...style, left: besideOf(x, wide, w, side) }}>
      {s.split('|').map((row, i) => {
        const [name = '', what = '', v = '', c = ''] = row.split('~');
        return (
          <p key={i} className={c === 'dim' ? 'dim' : ''}>
            <span>{name}</span>
            {what ? <b className={c}>{what}</b> : null}
            {v ? <b className={c}>{v}</b> : null}
          </p>
        );
      })}
    </div>
  );
}
