/**
 * Everything you have, and the line that runs through it. Left of now it is a time, right of now a move of every price at once. The other panes
 * follow it: they say what was then, or what would be.
 */
import { useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX } from 'react';
import { isWithout } from '../../base/fired.ts';
import { ifClosed } from '../../base/at-price.ts';
import { add, sign, toPixel } from '../../base/dec.ts';
import { shareOf } from '../../base/made.ts';
import { usePart } from '../../base/use-live.ts';
import { totalOf } from '../../base/total.ts';
import type { Dec, Event, Plug, Point } from '../../plug.ts';
import { HouseIs, cash, everyTrade, marketsBy, pct, priced, seenOf, tone, usePlug, useSize } from '../columns/kit.tsx';
import { SOME, Unread, Why, useCounted, useGap, useHad, useLeftOut, useNoLine, useUnread, usePartOnly, useWhy } from '../columns/state.tsx';
import { useAt, useHead, type Times } from '../columns/times.tsx';
import { known } from '../columns/trail.ts';
import { dollars } from '../sheet/figures.ts';
import { REACH, rangeOf, spanOf, stamp, dayWord, timeWord, type Moment, type Span } from '../sheet/moment.ts';
import { ifAll, readNow } from '../sheet/rows.ts';
import { FOOT, GAP, TOP, drawLeft, drawRight, even, gutOf, pen, scaleOf, wrapped, type Bend, type Mark, type Scale } from './hero-ink.ts';
import { useLean } from './lean.ts';
import { Lens } from './parts.tsx';
import { fits, useGain, useSpans } from './reach.ts';
import { tint, useLook } from './tone.ts';
import { useWould } from './would.ts';
import { useKept, useOn, useOnLayout } from '../columns/kept.ts';
import { useScenario, PriceTotal } from '../first/scenario.tsx';
import { useOutside } from '../columns/outside.ts';

export const SPANS: readonly (readonly [Span, string])[] = [
  ['day', 'Day'],
  ['week', 'Week'],
  ['month', 'Month'],
  ['quarter', '3 months'],
  ['year', 'Year'],
];
/** Beside the right half stand the dollars it goes by. */
const END = 60;
/** Nearby stops/targets within 0.25% coalesce into one breakpoint pair; keep at most 9 extra pairs so total samples stay <= 59. */
const BREAKPOINT_MERGE = 0.0025;
const MAX_BREAKPOINT_CLUSTERS = 9;
const BREAKPOINT_EPS = 0.0002;

function sampleMoves(points: readonly { readonly move: number; readonly weight: number }[]): number[] {
  const inRange = points.filter((q) => Math.abs(q.move) <= REACH).sort((a, b) => a.move - b.move);
  const clusters: { lo: number; hi: number; weight: number }[] = [];
  for (const q of inRange) {
    const last = clusters.at(-1);
    if (last && q.move - last.lo <= BREAKPOINT_MERGE) {
      last.hi = q.move;
      last.weight += q.weight;
    } else {
      clusters.push({ lo: q.move, hi: q.move, weight: q.weight });
    }
  }
  const kept =
    clusters.length > MAX_BREAKPOINT_CLUSTERS
      ? [...clusters].sort((a, b) => b.weight - a.weight).slice(0, MAX_BREAKPOINT_CLUSTERS)
      : clusters;
  const raw = [
    ...Array.from({ length: 41 }, (_, i) => -REACH + (i / 40) * 2 * REACH),
    ...kept.flatMap((c) => [c.lo - BREAKPOINT_EPS, c.hi + BREAKPOINT_EPS]),
  ]
    .filter((v) => Math.abs(v) <= REACH + 1e-9)
    .sort((a, b) => a - b);
  const out: number[] = [];
  for (const v of raw) if (!out.length || v - out.at(-1)! > 1e-5) out.push(v);
  return out;
}

export function Hero({ children }: { children?: React.ReactNode }): JSX.Element {
  const s = useScenario();
  const times = useContext(HouseIs).times!,
    span = useSyncExternalStore(times.line.watch, () => times.line.span),
    spans = useSpans(SPANS);
  return (
    <>
      <header className="hero-head">
        {s ? <PriceTotal /> : <Total span={span} />}
        {s ? null : children}
        {/* It keeps the room of all five, so that what stands beside it never moves under a finger when the past is read. */}
        <div className="reach-room">
          <Lens of={spans} on={span} set={(s) => times.line.reach(s)} label="How far back" />
        </div>
      </header>
      <Line times={times} span={span} />
    </>
  );
}
/** The one figure that changes with every price. It draws alone. */
function Total({ span }: { span: Span }): JSX.Element {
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
          </>
        )}
      </p>
    </div>
  );
}
/** The last 24 hours always stand beside the sum. What the line shows comes after it. Where prices of that time are missing it says so: a figure without them would be a guess. */
function Gain({ span }: { span: Span }): JSX.Element {
  const { did, share, word, why } = useGain(span);
  return did ? (
    <>
      <span className={tone(did)}>{cash(did, true)}</span>
      {share ? <span className={tone(did)}>{pct(share)}</span> : null}
      <span>{word}</span>
    </>
  ) : why ? (
    // the reason is a whole sentence: it stands in "In the last 24 hours" beside this, and in the line's own place where there is none
    <span>{`What it made ${word} isn’t known`}</span>
  ) : (
    <> </>
  );
}
const words = (all: readonly string[]): string => (all.length > 1 ? `${all.slice(0, -1).join(', ')} and ${all.at(-1)}` : (all[0] ?? ''));

function Line({ times, span }: { times: Times; span: Span }): JSX.Element {
  const scenario = useScenario();
  const plug = usePlug(),
    [box, { w, h }] = useSize<HTMLDivElement>(),
    ink = useRef<HTMLCanvasElement>(null),
    worth = plug.worth(rangeOf(span), 'everything'),
    out = useLeftOut(),
    noLine = useNoLine('Your line begins today'),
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
      const v = toPixel(totalOf(a) ?? '0');
      return stood.current !== null && Math.abs(v - stood.current) < step.current ? stood.current : (stood.current = v);
    }),
    total = 'value' in k ? k.value : null;
  // What a move of every price would make is worked out again when a position/order/margin/guard changed, or when equity moved by 0.1%.
  const own = usePart(plug.positions, (p) =>
      p
        .map(
          (x) =>
            `${x.market}|${x.side}|${x.size}|${x.entry}|${x.margin}|${x.liquidation ?? ''}|${x.leverage}|${x.marginMode}|${x.stop?.trigger ?? ''}|${x.stop?.covers ?? ''}|${x.target?.trigger ?? ''}|${x.target?.covers ?? ''}|${x.guards?.map((g) => `${g.kind}:${g.state}:${g.trigger}:${g.covers}`).join(',') ?? ''}`,
        )
        .join(';'),
    ),
    lie = usePart(seenOf(plug).holdings, (h) => h.map((x) => x.asset + (x.asset === 'USDC' ? '' : x.amount)).join()),
    ord = usePart(plug.orders, (o) => o.map((x) => `${x.id}|${x.size}|${x.filled}|${x.price ?? ''}|${x.trigger ?? ''}`).join(';')),
    base = useRef(0),
    counted = useCounted();
  if (total !== null && Math.abs(total / (base.current || 1) - 1) > 0.001) base.current = total;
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
    most = past.reduce((x, p) => Math.max(x, p.v), total ?? 0),
    gut = w > 420 ? gutOf(most, total ?? 0, h) : 0;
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
  // One step for each percent, and bounded coalesced breakpoints around stops and targets where the line bends.
  const right = useKept(
    [
      w > 0,
      plug,
      total === null,
      counted,
      base.current,
      'value' in own && own.value,
      'value' in lie && lie.value,
      'value' in ord && ord.value,
    ],
    () => {
      if (!w || total === null || counted !== 'all') return null;
      const n = readNow(plug),
        stops = [...n.positions.values()].flatMap((p) => {
          const weight = Math.abs(toPixel(p.value));
          return (
            [
              [p.stop, false],
              [p.target, true],
            ] as const
          ).flatMap(([e, good]) => {
            const v = e ? toPixel(e.trigger) / toPixel(p.mark) - 1 : 9;
            return Math.abs(v) <= REACH ? [{ move: v, good, weight }] : [];
          });
        }),
        // A coin that is owned bends it where its stop or its order waits.
        waits = n.lying.flatMap((c) => {
          const now = c.price ? toPixel(c.price) : 0;
          return now
            ? (c.waits ?? []).map((x) => ({
                move: toPixel(x.price) / now - 1,
                good: x.what === 'sell',
                buys: x.what === 'buy',
                weight: Math.abs(toPixel(x.price) * toPixel(x.size)),
              }))
            : [];
        }),
        met = [...stops, ...waits.filter((x) => !x.buys && Math.abs(x.move) <= REACH)],
        at = sampleMoves([...stops, ...waits]);
      return { stops: met, flat: at.map((v): Bend => ({ move: v, change: ifAll(plug, n, v).change })) };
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
  useOnLayout([w, h, total, past, plug, devicePixelRatio, inked, right, counted, turn, l, marks, gut, note], () => {
    const cv = ink.current;
    if (!cv || !w || h < 60 || total === null) return;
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
      s = (scale.current = scaleOf(past, total, leaning ? [...bent, ...flat] : flat, h, down)),
      p = pen(g, k, h),
      now = Date.now();
    step.current = Math.max(0.01, ((s.hi - s.lo) / Math.max(1, bottom - TOP - 8)) * 0.5);
    drawLeft(p, { pts: past, from: now - ms, now, gut, nowX: then, marks }, s, total);
    if (right) drawRight(p, { flat, bent: leaning ? bent : null, stops: right.stops, x0, x1, edge: w }, s);
    else {
      g.font = '500 11px Glass, sans-serif';
      g.textAlign = 'left';
      g.fillStyle = tint('t3', 0.58);
      wrapped(
        g,
        counted === 'reading' ? 'Reading your trades…' : 'Your trades can’t be read right now, so this isn’t known.',
        x1 - x0,
      ).forEach((line, i) => g.fillText(line, x0, s.mid - 12 + i * 15));
    }
    shape.current++;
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
          : total === null
            ? 0
            : s.y(total),
    side = m.is === 'if' ? (m.move > 0 ? 'left' : 'right') : x > then - 250 ? 'left' : 'right';
  const put = (e: React.PointerEvent, held?: boolean): void => {
      const r = box.current!.getBoundingClientRect(),
        z = r.width / (w || 1);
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
      aria-valuetext={times.word() || 'Now'}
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
            If every price moves
          </span>
          <i className={`line-rule${hot || m.is !== 'now' ? ' on' : ''}`} style={{ transform: `translateX(${x}px)`, height: bottom }} />
          <i className="line-dot" style={{ transform: `translate(${x}px,${dotY}px)` }} />
          {m.is === 'now' || scenario ? null : (
            <Told
              span={span}
              since={past[0]?.t ?? 0}
              near={(12 / Math.max(1, then - gut)) * ms}
              style={{
                ...(side === 'left' ? { right: w - x + 14 } : { left: x + 14 }),
                ...(dotY < (TOP + bottom) / 2 ? { bottom: FOOT + 6 } : { top: TOP - 8 }),
              }}
            />
          )}
        </>
      ) : null}
    </div>
  );
}
const NONE = { read: () => ({ is: 'loading' as const }), watch: () => () => {} };
/** Money that came in or went out, and what each trade that ended had made. */
function marksOf(plug: Plug, came: readonly Event[]): readonly Mark[] {
  const out: Mark[] = [];
  for (const e of came) out.push({ t: e.at, v: e.what === 'withdrawal' ? -Math.abs(toPixel(e.amount!)) : toPixel(e.amount!), is: 'money' });
  for (const t of known(everyTrade(plug)?.read()) ?? []) out.push({ t: t.closedAt, v: Number(t.result), is: 'trade' });
  return out;
}
/** What the hand stands on, exactly: when, how much, how far that was from the start of the picture, and what made it. On the right: what the move would make, and which stops and targets it reaches at which price. */
function Told({
  span,
  since,
  near,
  style,
}: {
  span: Span;
  /** Where the picture begins. */ since: number;
  /** So close to a trade that ended, its name belongs here too. */ near: number;
  style: React.CSSProperties;
}): JSX.Element | null {
  const plug = usePlug(),
    s = useAt((t) => {
      const at = t.at,
        line = (name: string, v: Dec | null, what = '', c = v ? tone(v) : ''): string =>
          [name, what, v === null ? '' : cash(v, true), c].join('~');
      if (at.is === 'then') {
        const u = t.until(),
          whole = t.whole(),
          made = u ? add(u.trading, u.coins, u.funding, u.fees) : null,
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
        bare = [...n.positions.values()]
          .filter((q) => isWithout(q) && (q.side === 'long') === at.move < 0 && Math.abs(at.move) > 0.0005)
          .map((q) => name(q.market));
      return [
        [`${pct(at.move.toFixed(4), 1)}`, `${dollars(i.change, 0, true)}`, '', tone(String(i.change))].join('~'),
        ...hit.slice(0, 5).map((e) => {
          const p = n.positions.get(e.market),
            at_ = e.ends === 'stop' ? p?.stop?.trigger : e.ends === 'target' ? p?.target?.trigger : e.price;
          return line(
            `${name(e.market)} ${e.ends === 'liquidation' ? 'closed by force' : e.ends} ${at_ ? priced(marketsBy(plug).get(e.market) ?? null, at_) : ''}`,
            ifClosed(e),
          );
        }),
        ...i.own.flatMap((c) => {
          const m = c.market ? (marketsBy(plug).get(c.market) ?? null) : null,
            last = c.met.at(-1)!;
          return c.ends
            ? [line(`${c.asset} you own, ${c.ends} ${priced(m, last.price)}`, c.change)]
            : c.met.slice(0, 2).map((x) => `${c.asset} coin, ${x.what} ${priced(m, x.price)} fills~~~`);
        }),
        ...(hit.length > 5 ? [[`${hit.length - 5} more end`, '', '', 'dim'].join('~')] : []),
        ...(i.unsure ? [['A forced close can’t be ruled out', '', '', ''].join('~')] : []),
        ...(i.worst != null ? [['At worst', dollars(i.worst, 0, true), '', tone(String(i.worst))].join('~')] : []),
        ...(bare.length ? [[`${words(bare)} ${bare.length > 1 ? 'have' : 'has'} no stop`, '', '', 'dim'].join('~')] : []),
      ].join('|');
    });
  if (!s) return null;
  return (
    <div className="line-told" style={style}>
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
