/** What somebody holds as the ten minutes begin, and the four things they can do about it, under the thumb. A stop is pulled on the chart itself. */
import { useEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { add, cmp, div, isZero, max, min, mul, sub, toStep } from '../../../base/dec.ts';
import { coin, figure } from '../../../base/recorded-words.ts';
import { stopNoun, withA } from '../../../base/stop-words.ts';
import type { Dec, Plug } from '../../../plug.ts';
import type { ReplayDecision, ReplayPosition, ReplayScenarioPublic } from '../../../plug/replay.ts';
import { firstStop, roundUp } from '../../desk/recorded/steps.ts';
import { cash, pct, tone } from '../../columns/kit.tsx';
import { createReplayPlug } from '../../replay/replay-plug.ts';
import { costs } from '../cents.ts';
import { Pane } from '../pool.tsx';
import { Hour, type Stop } from './hour.tsx';
import './ten.css';

export type Which = 'close' | 'stop' | 'flip' | 'none';
interface AskProps {
  hour: ReplayScenarioPublic;
  says: { readonly holds: string; readonly asks: string; readonly quiet: string };
  /** Whose position it is about, where an account holds several. Left out: the hour's own. */ market?: string;
  /** The other positions, to turn to. */ others?: ReactNode;
  /** The stop is on its way to its place. */ pulls: boolean;
  pull(on: boolean): void;
  stop: Dec | null;
  askStop(at: Dec): void;
  running: Which | null;
  fault: string;
  decide(which: Which, decision: ReplayDecision): void;
}
/**
 * How far from now a stop can be pulled: to where the exchange would close it. Where that is far away, or nowhere, three times what the price has
 * moved in the half hour before, so that what the thumb pulls through is what these ten minutes could reach.
 */
function reach(hour: ReplayScenarioPublic, p: ReplayPosition, end: Dec | null): Dec {
  const long = p.side === 'long',
    mark = p.markPrice,
    seen = (hour.leadCandles.find((c) => c.symbol === p.symbol)?.candles ?? []).filter((c) => c.openMs < hour.startMs).slice(-30),
    top = seen.reduce((v, c) => max(v, c.highPrice), mark),
    low = seen.reduce((v, c) => min(v, c.lowPrice), mark),
    far = max(mul(sub(top, low), '3', 'ceil'), mul(mark, '0.004', 'ceil')),
    at = long ? sub(mark, far) : add(mark, far);
  return end !== null && cmp(end, at) === (long ? 1 : -1) ? end : at;
}

export function Ask({
  hour,
  says,
  market = hour.primaryMarket,
  others,
  pulls,
  pull,
  stop,
  askStop,
  running,
  fault,
  decide,
}: AskProps): JSX.Element | null {
  // The same engine that works out the desk's own review, so that both say the same cents.
  const book: Plug = useMemo(() => createReplayPlug({ scenario: hour, onDecision: async () => ({ ok: true }) }), [hour]),
    held = book.positions.read(),
    markets = book.markets.read(),
    r = held.is === 'known' ? (held.value.find((x) => x.market === market) ?? held.value[0]) : undefined,
    m = markets.is === 'known' ? markets.value.find((x) => x.id === r?.market) : undefined,
    p = hour.positions.find((x) => x.symbol === r?.market);
  const say = useRef<HTMLHeadingElement>(null),
    was = useRef(pulls);
  useEffect(() => {
    if (was.current === pulls) return;
    was.current = pulls;
    say.current?.focus({ preventScroll: true });
  }, [pulls]);
  if (!r || !m || !p || isZero(r.size)) return null;
  const long = r.side === 'long',
    finest = m.priceStep(r.mark),
    end = r.liquidation,
    edge = reach(hour, p, end),
    first = firstStop({ ...r, liquidation: edge }, finest),
    at = stop ?? first,
    room = sub(max(r.mark, edge), min(r.mark, edge)),
    step = roundUp(div(room, '80', 'ceil'), finest),
    nudge = roundUp(div(room, '20', 'ceil'), finest),
    // It stands between now and where the exchange would close it, and never on either.
    near = toStep(long ? sub(r.mark, step) : add(r.mark, step), step, long ? 'floor' : 'ceil'),
    far = toStep(long ? add(edge, step) : sub(edge, step), step, long ? 'ceil' : 'floor'),
    line: Stop | null = at ? { at, from: near, to: far, step, set: askStop } : null,
    size = `${figure(r.size)} ${coin(p)}`,
    exit = long ? 'Sells' : 'Buys',
    guard = stopNoun(p.side),
    closes = book.preview({ do: 'close', market: r.market, share: '1', kind: 'market' }),
    turns = book.preview({ do: 'flip', market: r.market }),
    guards = at ? book.preview({ do: 'protect', market: r.market, stop: at, target: 'keep' }) : null,
    wrong = guards?.problems.find((x) => x.weight === 'stops')?.words,
    busy = running !== null;
  /** To the next round price, wherever the thumb left it. */
  const move = (way: 'floor' | 'ceil'): void => {
    if (!line || !at) return;
    const even = toStep(at, nudge, way),
      to = cmp(even, at) !== 0 ? even : way === 'floor' ? sub(at, nudge) : add(at, nudge);
    askStop(max(min(to, max(line.from, line.to)), min(line.from, line.to)));
  };
  const Choice = (which: Which, name: string, press: () => void, facts: readonly [string, ReactNode]): JSX.Element => (
    <button type="button" disabled={busy} data-on={running === which || undefined} onClick={press}>
      <b>{name}</b>
      <span>{facts[0]}</span>
      <span>{facts[1]}</span>
    </button>
  );
  return (
    <>
      <Pane className="tn-hold" label="The trade" r={14}>
        <h1>{says.holds}</h1>
        <p>The next ten minutes are hidden.</p>
        {others}
        <dl>
          <div>
            <dt>Entry</dt>
            <dd>{figure(p.entryPrice)}</dd>
          </div>
          <div>
            <dt>Open P&amp;L</dt>
            <dd className={tone(r.profit)}>{cash(r.profit, true)}</dd>
          </div>
          {end === null ? null : (
            <div>
              <dt>Liquidation</dt>
              <dd>
                {figure(end)} {r.room == null ? null : <small>{pct(r.room, 1, false)}</small>}
              </dd>
            </div>
          )}
        </dl>
        <Hour of={hour} position={p} stop={pulls ? line : null} />
      </Pane>
      <Pane className="tn-ask" label={pulls ? `Where does the ${guard} stand?` : says.asks} r={14}>
        {pulls && at ? (
          <>
            <div className="tn-q">
              <h2 ref={say} tabIndex={-1}>
                Where does your {guard} stand?
              </h2>
              <small role={fault ? 'alert' : 'status'}>{fault || (busy ? 'Running the ten minutes…' : 'Pull the line')}</small>
            </div>
            <div className="tn-pick">
              <button type="button" aria-label={`Lower the ${guard}`} disabled={busy} onClick={() => move('floor')}>
                −
              </button>
              <output aria-live="polite">{figure(at)}</output>
              <button type="button" aria-label={`Raise the ${guard}`} disabled={busy} onClick={() => move('ceil')}>
                +
              </button>
            </div>
            <p className="tn-there">
              {wrong ?? (
                <>
                  {exit} {size} there: <b className={tone(guards?.ifStop)}>{cash(guards?.ifStop, true)}</b> with the fee. A jump past it
                  fills worse.
                </>
              )}
            </p>
            <div className="tn-acts">
              <button type="button" className="press quiet" disabled={busy} onClick={() => pull(false)}>
                Back
              </button>
              <button
                type="button"
                className="press"
                disabled={busy || !!wrong}
                onClick={() =>
                  decide('stop', {
                    kind: 'protect',
                    symbol: r.market,
                    stopAction: 'set',
                    stopPrice: at,
                    targetAction: 'keep',
                    targetPrice: null,
                  })
                }
              >
                Set this {guard}
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="tn-q">
              <h2 ref={say} tabIndex={-1}>
                {says.asks}
              </h2>
              <small role={fault ? 'alert' : 'status'}>{fault || (busy ? 'Running the ten minutes…' : says.quiet)}</small>
            </div>
            <div className="tn-four" aria-busy={busy}>
              {Choice(
                'close',
                'Close',
                () => decide('close', { kind: 'close', symbol: r.market, share: '1', orderType: 'market', price: null }),
                [
                  `${exit} at ${closes.price ? figure(closes.price) : 'the market'}`,
                  <>
                    <em className={tone(closes.earns?.amount)}>{cash(closes.earns?.amount, true)}</em> with fee
                  </>,
                ],
              )}
              {Choice('stop', `Set ${withA(guard)}`, () => pull(true), [
                at ? `${exit} at ${figure(at)}` : `${exit} at a price`,
                <>
                  <em className={tone(guards?.ifStop)}>{cash(guards?.ifStop, true)}</em> there
                </>,
              ])}
              {Choice('flip', 'Reverse', () => decide('flip', { kind: 'flip', symbol: r.market }), [
                `Then ${figure(r.size)} ${long ? 'short' : 'long'}`,
                <>Fee {costs(turns.fee)}</>,
              ])}
              {Choice('none', 'Do nothing', () => decide('none', null), [
                `Keeps ${size}`,
                end === null ? 'No liquidation' : <>Liquidation {figure(end)}</>,
              ])}
            </div>
          </>
        )}
      </Pane>
    </>
  );
}

/** The same four choices for the costly ten minutes of an account: one press decides here as well. */
export function AskOf({
  hour,
  market,
  own,
  others,
  running,
  onRun,
}: {
  hour: ReplayScenarioPublic;
  market: string;
  /** It is their own account. */ own: boolean;
  others?: ReactNode;
  running: boolean;
  onRun(decision: ReplayDecision): void;
}): JSX.Element | null {
  const [pulls, pull] = useState(false),
    [stop, askStop] = useState<Dec | null>(null),
    [chose, choose] = useState<Which | null>(null),
    p = hour.positions.find((x) => x.symbol === market);
  if (!p) return null;
  const size = `${figure(p.size)} ${coin(p)}`,
    who = own ? 'You' : 'This account';
  return (
    <Ask
      hour={hour}
      market={market}
      others={others}
      says={{
        holds: p.side === 'long' ? `${who} held ${size}.` : `${who} ${own ? 'were' : 'was'} short ${size}.`,
        asks: 'What would you have done?',
        quiet: 'Nothing is sent',
      }}
      pulls={pulls}
      pull={pull}
      stop={stop}
      askStop={askStop}
      running={running ? chose : null}
      fault=""
      decide={(which, decision) => {
        choose(which);
        onRun(decision);
      }}
    />
  );
}
