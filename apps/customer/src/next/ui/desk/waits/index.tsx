/** Orders that wait for the market: what one will do while it is typed, its row in the open orders, and the line when it has happened. */
import { toPixel } from '../../../base/dec.ts';
import { shrinkButton, tightenButton } from '../../../base/command/shared-words.ts';
import { aheadAt, atStop, atTarget } from '../../../base/exits.ts';
import { canOfferFix, coversRest, currentPosition } from '../../../base/cover.ts';
import { draftExitSide, stopAction, stopNoun, type ExitSide } from '../../../base/stop-words.ts';
import { still } from '../../../base/still';
import { whileAway } from '../../../base/waits.ts';
import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { staysWords } from '../../columns/alone.ts';
import type { Danger, Draft, Live, Preview, Step } from '../../../plug';
import type { Leaving, Wait, WaitLook, When } from '../../../plug/waits';
import { countdown } from '../../../base/format';
import {
  base,
  Buffered,
  cash,
  costs,
  makes,
  clock,
  day,
  Icon,
  Pair,
  price,
  tone,
  Tool,
  units,
  useDeskEvents,
  useFeed,
  useMarket,
  useNow,
  usePlug,
  useQuote,
  useShell,
  val,
} from '../core';
import { useBars } from '../chart';
import { ticketDraft, typedWait } from './typed';
import './waits.css';
import { composing, ENTER } from '../../../base/keys.ts';

const none: Live<readonly Wait[]> = still({ is: 'known', value: [], at: 0 });
const LENGTH = { '5m': '5 min', '15m': '15 min', '1h': 'Hour', '4h': '4 h', '1d': 'Day' } as const;
/** "RSI 14 goes below 30", and its candle beside it in the column of prices. */
const goesOf = ({ says }: Extract<When, { is: 'watch' }>) => says.replace(/ on (?:the )?\d+[mhd]\b.*$/, '');
const candleOf = ({ watch: { frame, on } }: Extract<When, { is: 'watch' }>) =>
  frame === null ? '–' : on === 'close' ? `${frame} close` : frame;
/** "Hour closes below", "Falls to": what it waits for, in the words of a table. */
export const waitsOn = (w: When) =>
  w.is === 'watch'
    ? big(goesOf(w))
    : w.is === 'touch'
      ? w.way === 'up'
        ? 'Rises to'
        : 'Falls to'
      : `${LENGTH[w.step]} closes ${w.way === 'up' ? 'above' : 'below'}`;
const big = (x: string) => x.charAt(0).toUpperCase() + x.slice(1);

/** Those that still wait or are ready, the ready ones first. */
export function useWaits() {
  const all = val(useFeed(usePlug().waits ?? none));
  return useMemo(
    () => (all ?? []).filter((w) => w.state !== 'over').sort((a, b) => +(b.state === 'ready') - +(a.state === 'ready') || b.at - a.at),
    [all],
  );
}

/** The last candles, the line it waits at, and the candle it waits for. */
function Candles({ market, when }: { market: string; when: When }) {
  const step: Step = when.is === 'close' ? when.step : (when.is === 'watch' && when.watch.frame) || '1h',
    bars = val(useBars(market, step)[0])?.slice(-34),
    q = val(useQuote(market)),
    m = useMarket(market);
  const W = 372,
    H = 132,
    right = 62,
    // An indicator has no line on the scale of prices, so the candles stand alone.
    goal = when.is === 'watch' ? null : when,
    line = goal && toPixel(goal.price),
    room = 9.1;
  if (!bars?.length) return <div className="waitChart" />;
  const lo0 = Math.min(line ?? Infinity, ...bars.map((b) => b.l)),
    hi0 = Math.max(line ?? -Infinity, ...bars.map((b) => b.h)),
    pad = (hi0 - lo0) * 0.09 || 1,
    lo = lo0 - pad,
    hi = hi0 + pad;
  const y = (p: number) => Math.round(((hi - p) / (hi - lo)) * (H - 4)) + 2.5,
    x = (i: number) => W - right - 6 - (bars.length - i) * room;
  const last = bars.at(-1)!,
    ly = line === null ? -100 : y(line),
    now = q ? toPixel(q.mark) : last.c,
    ny = y(now),
    beyond = goal !== null && line !== null && (goal.way === 'up' ? now > line : now < line);
  // The two figures at the right never lie on each other.
  const apart = Math.abs(ly - ny) < 15 ? ((ly <= ny ? -1 : 1) * (15 - Math.abs(ly - ny))) / 2 : 0;
  return (
    <svg
      className="waitChart"
      viewBox={`0 0 ${W} ${H}`}
      role="img"
      aria-label={goal ? `${base(market)} with a line at ${price(goal.price, m)}` : `${base(market)} now`}
    >
      {goal && (
        <rect
          className={'zone ' + (goal.way === 'up' ? 'over' : 'under')}
          x="0"
          width={W - right}
          y={goal.way === 'up' ? 0 : ly}
          height={goal.way === 'up' ? ly : H - ly}
        />
      )}
      {(when.is === 'close' || (when.is === 'watch' && when.watch.on === 'close')) && (
        <rect className="awaited" x={x(bars.length - 1) - 1.5} width={room + 1} y="0" height={H} rx="2" />
      )}
      {bars.map((b, i) => {
        const up = b.c >= b.o,
          top = y(Math.max(b.o, b.c)),
          foot = y(Math.min(b.o, b.c)),
          mid = x(i) + 3.5;
        return (
          <g key={b.t} className={(up ? 'rise' : 'fall') + (i === bars.length - 1 ? ' open' : '')}>
            <path d={`M${mid} ${y(b.h)}V${y(b.l)}`} />
            <rect x={x(i) + 0.5} width="6" y={top} height={Math.max(1, foot - top)} />
          </g>
        );
      })}
      {goal && <path className="at" d={`M0 ${ly}H${W - right}`} />}
      <text className={'now' + (beyond ? ' beyond' : '')} x={W - 2} y={ny - apart + 4}>
        {price(q?.mark ?? String(last.c), m)}
      </text>
      {goal && (
        <text className="goal" x={W - 2} y={ly + apart + 4}>
          {price(goal.price, m)}
        </text>
      )}
    </svg>
  );
}
function Closes({ at, wide }: { at: number; wide?: boolean }) {
  const now = useNow();
  return (
    <>
      {wide ? 'This candle closes in ' : ''}
      {countdown(at, now)}
    </>
  );
}
/** What it does, in figures; the engine worked every one of them out. */
function Does({ does, market, side }: { does: Preview; market: string; side?: ExitSide | undefined }) {
  const m = useMarket(market),
    out = does.effect === 'closes' || does.effect === 'shrinks',
    guard = stopNoun(side);
  return (
    <>
      {does.size && (
        <Pair name={out ? 'Closes' : 'Size'}>
          <span data-own>{units(does.size)}</span> {base(market)}
        </Pair>
      )}
      {does.earns ? (
        <Pair name="Result">
          <b className={tone(does.earns.amount)}>{makes(does.earns.amount)}</b>
        </Pair>
      ) : null}
      {!out && does.value && <Pair name="Value">{cash(does.value)}</Pair>}
      {!out && atStop(does) != null && (
        <Pair
          name={
            does.exits?.stop
              ? `At ${guard} ` + price(does.exits.stop, m) + (aheadAt(does, 'stop') === null ? ' · est.' : ' · from now')
              : `At ${guard}`
          }
        >
          <b className={tone(atStop(does))}>{makes(atStop(does))}</b>
        </Pair>
      )}
      {!out && atTarget(does) != null && (
        <Pair
          name={
            does.exits?.target
              ? 'At target ' + price(does.exits.target, m) + (aheadAt(does, 'target') === null ? ' · est.' : ' · from now')
              : 'At target'
          }
        >
          <b className={tone(atTarget(does))}>{makes(atTarget(does))}</b>
        </Pair>
      )}
      {does.fee != null && <Pair name="Fee">{costs(does.fee)}</Pair>}
    </>
  );
}
/** Under the line in ⌘K: before Enter everybody sees what will happen, and where. */
export function WaitCard({ look }: { look: WaitLook }) {
  const positions = useFeed(usePlug().positions);
  useLayoutEffect(() => {
    typedWait.set(look);
  }, [look]);
  useEffect(() => () => typedWait.set(null), []);
  if (!look.when || !look.market) return null;
  const { when, market } = look;
  const openPos = val(positions)?.find((p) => p.market === market);
  const waitSide = look.ask?.draft ? draftExitSide(look.ask.draft, openPos?.side) : openPos?.side;
  return (
    <div className="waitCard">
      <Candles market={market} when={when} />
      <div className="waitDoes">
        <div className="waitHead">
          <b>{base(market)}</b>
          <span>{when.is === 'watch' ? when.says : `${waitsOn(when)} ${price(when.price, undefined)}`}</span>
        </div>
        {look.does ? <Does does={look.does} market={market} side={waitSide} /> : look.act && look.effect ? <p>{look.effect}</p> : null}
        <small>
          {look.closes ? <Closes at={look.closes} wide /> : when.is === 'watch' ? 'As soon as it happens' : 'At the trigger'}
          <br />
          {whileAway(look)}
        </small>
      </div>
      {look.warns && <p className="warn">{look.warns}</p>}
    </div>
  );
}

/** In the table of the open orders, in its own columns. */
export function WaitRow({ wait: w }: { wait: Wait }) {
  const p = usePlug(),
    { market, go, popup, review, tell } = useShell(),
    m = useMarket(w.market),
    ready = w.state === 'ready',
    out = w.does?.effect === 'closes' || w.does?.effect === 'shrinks',
    // what a close does to a trade that isn't read has no answer yet
    unread = w.draft?.do === 'close' && !w.does?.effect;
  const drop = () =>
    void p.waits?.drop(w.id).then((r) => {
      if (r.words) tell(r.words, !('refused' in r));
    });
  return (
    <tr className={'waitRow' + (market === w.market ? ' selected' : '')} data-state={w.state} title={`When ${w.words}, ${w.act}`}>
      <td>
        <button onClick={() => go('desk', w.market)}>
          <b>{base(w.market)}</b>
        </button>
      </td>
      <td className="waitAct">
        {w.draft ? big(w.act) : 'Tell me'}
        {w.does?.earns && <span className={tone(w.does.earns.amount)}> {makes(w.does.earns.amount)}</span>}
      </td>
      <td>
        {ready ? <b className="warn">Ready</b> : waitsOn(w.when)}
        {!ready && w.closes ? (
          <small>
            {' '}
            <Closes at={w.closes} />
          </small>
        ) : null}
      </td>
      <td>
        {ready ? (
          price(w.happened!.price, m)
        ) : w.when.is === 'watch' ? (
          candleOf(w.when)
        ) : (
          <button title="Change its price" onClick={() => popup('search', 'waiting ' + base(w.market))}>
            {price(w.when.price, m)} <Icon name="edit" size={11} />
          </button>
        )}
      </td>
      <td>{w.does?.size ? units(w.does.size) : '–'}</td>
      <td>–</td>
      <td>{!w.draft || unread ? '–' : out ? 'Yes' : 'No'}</td>
      <td>{clock(w.at)}</td>
      <td>
        {ready && w.draft ? (
          <button className="waitGo" onClick={() => review(w.draft!)}>
            Review
          </button>
        ) : (
          <span className="waitMode">{w.mode === 'send' ? 'Sends itself' : w.draft ? 'Asks you' : ''}</span>
        )}
        <Tool name="close" label={ready ? 'Let it pass' : 'Take away'} click={drop} />
      </td>
    </tr>
  );
}

/** It has happened: one line that says so, with what was asked for ready behind Enter. */
export function useReady() {
  const all = useWaits(),
    first = all.find((w) => w.state === 'ready' && w.draft);
  return { first, more: all.filter((w) => w.state === 'ready' && w.draft).length - 1 };
}
export function Ready({ wait: w, more }: { wait: Wait; more: number }) {
  const p = usePlug(),
    { review, tell } = useShell(),
    { asking } = useDeskEvents(),
    ref = useRef<HTMLDivElement>(null);
  const drop = () =>
      void p.waits?.drop(w.id).then((r) => {
        if (r.words) tell(r.words, !('refused' in r));
      }),
    send = () => review(w.draft!);
  const now = useRef({ drop, send });
  now.current = { drop, send };
  useEffect(() => {
    if (asking) return;
    const key = (e: KeyboardEvent) => {
      if (
        (e.key !== 'Enter' && e.key !== 'Escape') ||
        e.defaultPrevented ||
        composing(e) ||
        e.repeat ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.shiftKey ||
        document.querySelector('.summit dialog[open], .summit .workArea[inert], .summit :popover-open')
      )
        return;
      // Enter belongs to whatever button or field somebody stands on.
      if (
        e.target instanceof Element &&
        e.target.closest('input,select,textarea,canvas,button,a,[role=button],[role=slider]') &&
        !ref.current?.contains(e.target)
      )
        return;
      if (e.key === 'Enter' && e.target instanceof Element && e.target.closest('button')) return;
      e.preventDefault();
      if (e.key === 'Enter') now.current.send();
      else now.current.drop();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [asking]);
  const h = w.happened!;
  return (
    <div className="after waitReady" role="status" aria-label={h.words} ref={ref}>
      <div className="afterWords">
        <span>
          <b>{h.words}</b> <small>{h.late ? `${day(h.at)} ${clock(h.at)}, while you were away` : clock(h.at)}</small>
        </span>
        {w.why && <span>{w.why}</span>}
        {w.does?.earns && (
          <span>
            Now it brings <b className={tone(w.does.earns.amount)}>{makes(w.does.earns.amount)}</b>
          </span>
        )}
        {more > 0 && <span className="muted">{more} more</span>}
      </div>
      <button className="waitGo" onClick={send}>
        {big(w.act)} <kbd>{ENTER}</kbd>
      </button>
      <button className="afterDone" aria-label="Let it pass" onClick={drop}>
        Let it pass <kbd>Esc</kbd>
      </button>
    </div>
  );
}

/** "Can I walk away?" and what stands at the exchange when the last page closes. The repair is here only when no line below has it. */
const nothing: Live<Leaving | null> = still({ is: 'known', value: null, at: 0 });
export function LeavingLine() {
  const p = usePlug(),
    { review } = useShell(),
    source = p.walkAway ?? p.leaving,
    read = useFeed<Leaving | null>(source ?? nothing),
    l = val(read),
    all = useFeed(p.dangers),
    open = useFeed(p.positions);
  // Whoever asks gets an answer, also while there is none yet.
  // An answer of before is none: "You can go" would stand there while nobody knows whether the stops still do.
  if (!l || read.is === 'old')
    return source && read.is !== 'known' ? (
      <div className="leaving">
        <h4>Can I walk away?</h4>
        <p role="status" className="muted">
          {read.is === 'unknown'
            ? read.why
            : read.is === 'old'
              ? 'Your current risk can’t be confirmed. We keep checking.'
              : 'Reading your account…'}
        </p>
      </div>
    ) : null;
  const w = l.walk,
    // Of an account that is only looked at, no trade open is all there is to say.
    watching = p.mode === 'watching',
    d = w ? w.fix : l.fix,
    there = w && d && 'market' in d && val(all)?.some((x) => x.fix?.do === d.do && 'market' in x.fix && x.fix.market === d.market);
  return (
    <div className="leaving">
      <h4>Can I walk away?</h4>
      {!w && !watching && (
        <p role="status" className="muted">
          Not answered yet, your account is still being read.
        </p>
      )}
      {w && (
        <p role="status">
          <b className={w.is === 'go' ? 'pos' : 'warn'}>{w.words}.</b> {w.line}
        </p>
      )}
      {(!w || l.words !== '') && <p className={w && 'muted'}>{staysWords(l, w)}</p>}
      {d && !there && canOfferFix(open, d) && !watching && (
        <button className="minor" onClick={() => review(d)}>
          {'market' in d && d.market
            ? coversRest(currentPosition(open, d.market), d)
              ? `Cover all of ${base(d.market)}`
              : d.do === 'close'
                ? shrinkButton(base(d.market), d.share)
                : d.do === 'protect' && w?.fixLoss
                  ? tightenButton(
                      base(d.market),
                      w.fixLoss,
                      w.fixLossCount ?? Math.max(w.tighten?.length ?? 1, val(open)?.length ?? 1),
                      w.tighten?.length ?? 1,
                    )
                  : d.do === 'protect'
                    ? `Review ${stopNoun(currentPosition(open, d.market)?.side)} for ${base(d.market)}`
                    : 'Review cancelling'
            : 'Review cancelling'}
        </button>
      )}
    </div>
  );
}

const fixes = (d: Draft, covers: boolean, side?: import('../../../plug').Side) =>
  covers
    ? 'Cover it'
    : d.do === 'protect'
      ? stopAction(false, side)
      : d.do === 'close'
        ? d.share === '1'
          ? 'Close'
          : 'Close half'
        : 'Review';
/** Everything that is open and the trade in the ticket, the worst first. Each line has its one figure and, where one press helps, that press. */
export function RiskList() {
  const p = usePlug(),
    { review, go } = useShell(),
    s = useFeed(p.dangers),
    open = useFeed(p.positions),
    draft = useSyncExternalStore(ticketDraft.watch, ticketDraft.read);
  const list: readonly Danger[] | undefined = val(s) && draft && p.mode !== 'watching' && p.dangersWith ? p.dangersWith(draft) : val(s);
  // The card says once that a stop's figure is an estimate; on six lines the same words hide the figures.
  const same = ' if filled at the stop',
    once = !!list?.some((d) => d.words.includes(same));
  return (
    <>
      <LeavingLine />
      <Buffered of={s}>
        {once && <small className="muted">Estimated · stops filled at their price</small>}
        {list?.length ? (
          <div className="hurts">
            {list.map((d, i) => {
              // "BTC 2% lower: −$4,201, 42% of your account": the figure is what the eye should land on.
              const parts = d.words
                .replace(same, '')
                .replace(/≈(?=[−$])/g, '')
                .split(d.kind === 'weekend' ? /(\$[\d.,]*\d)/ : /(−\$[\d.,]*\d)/);
              return (
                <div
                  className="hurt"
                  key={d.kind + d.market + (d.draft ?? '') + i}
                  data-first={d.kind === 'near liquidation' || d.kind === 'late stop' || undefined}
                >
                  <button className="hurtWords" disabled={!d.market} onClick={() => go('desk', d.market!)}>
                    {parts.map((x, k) =>
                      k % 2 ? (
                        <b key={k} className="neg">
                          {x}
                        </b>
                      ) : (
                        <span key={k}>{x}</span>
                      ),
                    )}
                  </button>
                  {d.fix && canOfferFix(open, d.fix) && p.mode !== 'watching' && (
                    <button className="minor" onClick={() => review(d.fix!)}>
                      {fixes(d.fix, coversRest(currentPosition(open, d.market), d.fix), currentPosition(open, d.market)?.side)}
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <p>{s.is === 'old' ? 'What you have open is being checked.' : 'Nothing is open.'}</p>
        )}
      </Buffered>
    </>
  );
}
