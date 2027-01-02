/** What an order that waits will do while it is typed, and what can hurt while somebody is away: only the search and the reviews show these. */
import { toPixel } from '../../../base/dec.ts';
import { shrinkButton, tightenButton } from '../../../base/command/shared-words.ts';
import { aheadAt, atStop, atTarget, reviewStop } from '../../../base/exits.ts';
import { canOfferFix, coversRest, currentPosition } from '../../../base/cover.ts';
import { draftExitSide, stopAction, stopNoun, type ExitSide } from '../../../base/stop-words.ts';
import { still } from '../../../base/still';
import { HELD_THERE, waitScope, whileAway } from '../../../base/waits.ts';
import { useEffect, useLayoutEffect, useSyncExternalStore } from 'react';
import { staysWords } from '../../columns/alone.ts';
import type { Danger, Draft, Live, Preview, Step } from '../../../plug';
import { leaveTitle } from '../../../base/leave-words.ts';
import type { Leaving, WaitLook, Walk, When } from '../../../plug/waits';
import {
  base,
  Buffered,
  cash,
  costs,
  makes,
  Pair,
  price,
  tone,
  units,
  useFeed,
  useMarket,
  usePlug,
  useQuote,
  useShell,
  val,
} from '../core';
import { useBars } from '../chart';
import { ticketDraft, typedWait } from './typed';
import { Closes, waitsOn } from './row';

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
/** What it does, in figures; the engine worked every one of them out. */
function Does({
  does,
  draft,
  market,
  side,
}: {
  does: Preview;
  draft?: Draft | null | undefined;
  market: string;
  side?: ExitSide | undefined;
}) {
  const m = useMarket(market),
    /** The loss its review leads with. An addition names its own above. */ loss =
      does.effect !== 'adds' ? reviewStop(draft, does).makes : atStop(does),
    out = does.effect === 'closes' || does.effect === 'shrinks',
    guard = stopNoun(side),
    stopScope = waitScope(does, base(market), 'stop'),
    targetScope = waitScope(does, base(market), 'target');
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
      {stopScope && does.ownIfStop != null && (
        <Pair
          name={`This order · SL${does.ownAt?.stop ? ' ' + price(does.ownAt.stop, m) : ''}${does.worst ? ' · worst entry' : ' · est.'}`}
        >
          <b className={tone(does.ownIfStop)}>{makes(does.ownIfStop)}</b>
        </Pair>
      )}
      {stopScope && atStop(does) != null && does.exits?.stop && does.exits.stop !== does.ownAt?.stop && (
        <Pair name="First stop loss">{price(does.exits.stop, m)}</Pair>
      )}
      {!out && loss != null && (
        <Pair
          name={
            stopScope
              ? `${stopScope} · ${aheadAt(does, 'stop') === null ? 'est.' : 'from now'} SL PnL`
              : does.exits?.stop
                ? `At ${guard} ` + price(does.exits.stop, m) + (aheadAt(does, 'stop') === null ? ' · est.' : ' · from now')
                : `At ${guard}`
          }
        >
          <b className={tone(loss)}>{makes(loss)}</b>
        </Pair>
      )}
      {targetScope && does.ownIfTarget != null && (
        <Pair name={`This order · TP${does.ownAt?.target ? ' ' + price(does.ownAt.target, m) : ''} · est.`}>
          <b className={tone(does.ownIfTarget)}>{makes(does.ownIfTarget)}</b>
        </Pair>
      )}
      {targetScope && atTarget(does) != null && does.exits?.target && does.exits.target !== does.ownAt?.target && (
        <Pair name="First take profit">{price(does.exits.target, m)}</Pair>
      )}
      {!out && atTarget(does) != null && (
        <Pair
          name={
            targetScope
              ? `${targetScope} · ${aheadAt(does, 'target') === null ? 'est.' : 'from now'} TP PnL`
              : does.exits?.target
                ? 'At take profit ' + price(does.exits.target, m) + (aheadAt(does, 'target') === null ? ' · est.' : ' · from now')
                : 'At take profit'
          }
        >
          <b className={tone(atTarget(does))}>{makes(atTarget(does))}</b>
        </Pair>
      )}
      {does.fee != null && <Pair name="Fee">{costs(does.fee)}</Pair>}
    </>
  );
}
/**
 * Under the line in ⌘K: before Enter everybody sees what will happen, and where. `held`: the line that Enter takes is a stop entry, which the exchange
 * holds and which goes by itself. What is said of an order that we watch and that asks first would be untrue of it.
 */
export function WaitCard({ look, held = false }: { look: WaitLook; held?: boolean }) {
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
        {look.does ? (
          <Does does={look.does} draft={look.ask?.draft} market={market} side={waitSide} />
        ) : look.act && look.effect ? (
          <p>{look.effect}</p>
        ) : null}
        <small>
          {look.closes ? <Closes at={look.closes} wide /> : when.is === 'watch' ? 'As soon as it happens' : 'At the trigger'}
          <br />
          {held ? HELD_THERE : whileAway(look)}
        </small>
      </div>
      {look.warns && <p className="warn">{look.warns}</p>}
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
    all = useFeed(p.dangers);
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
      {w?.ahead && <p>{w.ahead}</p>}
      {(!w || l.words !== '') && <p className={w && 'muted'}>{staysWords(l, w)}</p>}
      {!watching && <WalkFix w={w} fix={there ? null : d} then={review} />}
    </div>
  );
}

/** The press that repairs it: all of it at once where one press can, or else the first thing that is missing. */
export function WalkFix({
  w,
  fix: d,
  then,
}: {
  w: Pick<Walk, 'ready' | 'fixLoss' | 'fixLossCount' | 'tighten'> | undefined;
  fix: Draft | null;
  then: (draft: Draft) => void;
}) {
  const open = useFeed(usePlug().positions);
  if (w?.ready) {
    const { orders, stops } = w.ready;
    return (
      <button className="minor" onClick={() => then({ do: 'leave', orders, stops })}>
        {leaveTitle({ orders, stops })}
      </button>
    );
  }
  if (!d || !canOfferFix(open, d)) return null;
  return (
    <button className="minor" onClick={() => then(d)}>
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
