/**
 * The recorded trade in somebody's hand. The chart takes the height that is there, and what they can do lies under the thumb: four choices, none of
 * them advised, and one press decides. A stop is pulled to its place on the chart itself. Then the ten minutes run, and what came of it stands here.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX, type ReactNode } from 'react';
import { doneRecorded, outcomeHere, recordedSession, runRecorded, standOn, type Outcome } from '../../../base/recorded.ts';
import { add, cmp, div, isZero, max, min, sub, toStep } from '../../../base/dec.ts';
import { coin, figure, holds, whenOf } from '../../../base/recorded-words.ts';
import { still } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Dec, Live, Plug } from '../../../plug.ts';
import type { ReplayDecision, ReplayScenarioPublic } from '../../../plug/replay.ts';
import { firstStop, roundUp } from '../../desk/recorded/steps.ts';
import { cash, pct, tone, useKnown } from '../../columns/kit.tsx';
import { Estimated } from '../../replay/estimated.tsx';
import { OutcomeView } from '../../replay/outcome.tsx';
import { toOwnTrades } from '../../replay/own-trades.ts';
import { createReplayPlug } from '../../replay/replay-plug.ts';
import { costs } from '../cents.ts';
import { Pane } from '../pool.tsx';
import { carry, land as arrive } from './carry.ts';
import { Hour, type Stop } from './hour.tsx';
import type { TenProps } from './way.ts';
import '../../replay/replay.css';
import './ten.css';

const NONE: Live<ReplayScenarioPublic> = still({ is: 'unknown', why: 'No recorded trade is here right now.' });
type Which = 'close' | 'stop' | 'flip' | 'none';

export function TenRoom({ plug, id, part, turn, back }: TenProps): JSX.Element {
  const source = plug.replay ? recordedSession(plug.replay, id ?? undefined) : null,
    session = useLive(source ?? NONE),
    hour = 'value' in session ? session.value : null,
    who = useKnown(plug.who),
    [out, land] = useState<{ readonly it: Outcome; readonly settled: boolean } | null>(null),
    [running, run] = useState<Which | null>(null),
    [fault, tell] = useState(''),
    [stop, askStop] = useState<Dec | null>(null),
    [info, inform] = useState(false),
    sending = useRef(false),
    here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const top = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const room = top.current?.closest('.room');
    if (room) room.scrollTop = 0;
    inform(false);
  }, [part]);

  const decide = async (which: Which, decision: ReplayDecision): Promise<void> => {
    if (!plug.replay || !hour || sending.current) return;
    sending.current = true;
    run(which);
    tell('');
    const it = await runRecorded(plug.replay, hour, decision);
    sending.current = false;
    run(null);
    // They went back meanwhile: nothing opens over what they look at now.
    if (!here.current) return;
    if (!it.ok) return tell(it.words);
    doneRecorded();
    land({ it: { scenario: hour, decision, result: it.value }, settled: false });
    carry();
    turn('result');
  };

  // The page of an outcome keeps the decision, not the figures: loaded again, the same ten minutes run again and end to the cent as they did.
  const shown = part === 'result' ? out : null;
  useEffect(() => (shown ? standOn(shown.it.scenario.id, shown.it.decision) : undefined), [shown]);
  const lost = part === 'result' && !out && hour !== null;
  useEffect(() => {
    if (!lost || !plug.replay || !hour) return;
    const was = outcomeHere();
    if (was?.id !== hour.id) return turn('');
    let gone = false;
    void runRecorded(plug.replay, hour, was.decision).then((it) => {
      if (gone) return;
      if (it.ok) return land({ it: { scenario: hour, decision: was.decision, result: it.value }, settled: true });
      tell(it.words);
      turn('');
    });
    return () => void (gone = true);
  }, [lost, plug, hour, turn]);

  const again = useCallback(() => {
    carry();
    turn('');
  }, [turn]);
  const own = useCallback(() => toOwnTrades(plug, back, true), [plug, back]);
  const there = shown !== null;
  useLayoutEffect(() => {
    if (top.current) arrive(top.current);
  }, [part, there]);
  const gaps = shown ? shown.it.result.gaps : (hour?.gaps ?? []);
  return (
    <div className="tn-room rp-ph-room" data-part={part || 'ask'} ref={top}>
      <div className="rp-ph-top">
        <button type="button" className="back-to" onClick={part === '' ? back : again}>
          {part === '' ? '← Home' : '← Back'}
        </button>
        {hour ? <span className="tn-when">{whenOf(hour)} · Recorded prices</span> : null}
        {hour ? (
          <button type="button" className="rp-link-quiet" onClick={() => inform(true)}>
            Estimates
          </button>
        ) : null}
      </div>
      {!hour || lost ? (
        <Pane className="tn-wait">
          {session.is === 'unknown' ? (
            <>
              <p role="alert">{session.why || 'The recorded trade did not load.'}</p>
              <button type="button" className="press" onClick={() => source?.again()}>
                Try again
              </button>
            </>
          ) : (
            <p role="status">{lost ? 'Running the ten minutes…' : 'Loading a recorded trade…'}</p>
          )}
        </Pane>
      ) : shown ? (
        <OutcomeView
          phone
          recorded
          ownAccount={false}
          scenario={shown.it.scenario}
          result={shown.it.result}
          lastDecision={shown.it.decision}
          running={false}
          settled={shown.settled}
          onOwn={who?.as === 'visitor' ? own : undefined}
          onTryAgain={again}
        />
      ) : (
        <Ask
          hour={hour}
          pulls={part === 'stop'}
          pull={(on) => turn(on ? 'stop' : '')}
          stop={stop}
          askStop={askStop}
          running={running}
          fault={fault}
          decide={(which, decision) => void decide(which, decision)}
        />
      )}
      {info ? <Estimated gaps={gaps} shut={() => inform(false)} /> : null}
    </div>
  );
}

interface AskProps {
  hour: ReplayScenarioPublic;
  /** The stop is on its way to its place. */ pulls: boolean;
  pull(on: boolean): void;
  stop: Dec | null;
  askStop(at: Dec): void;
  running: Which | null;
  fault: string;
  decide(which: Which, decision: ReplayDecision): void;
}
function Ask({ hour, pulls, pull, stop, askStop, running, fault, decide }: AskProps): JSX.Element | null {
  // The same engine that works out the desk's own review, so that both say the same cents.
  const book: Plug = useMemo(() => createReplayPlug({ scenario: hour, onDecision: async () => ({ ok: true }) }), [hour]),
    held = book.positions.read(),
    markets = book.markets.read(),
    r = held.is === 'known' ? (held.value.find((x) => x.market === hour.primaryMarket) ?? held.value[0]) : undefined,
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
    first = firstStop(r, finest),
    at = stop ?? first,
    end = r.liquidation,
    room = sub(max(r.mark, end ?? r.mark), min(r.mark, end ?? r.mark)),
    step = roundUp(end === null ? '1' : div(room, '80', 'ceil'), finest),
    nudge = roundUp(end === null ? '10' : div(room, '20', 'ceil'), finest),
    // It stands between now and where the exchange would close it, and never on either.
    near = toStep(long ? sub(r.mark, step) : add(r.mark, step), step, long ? 'floor' : 'ceil'),
    far = end === null ? null : toStep(long ? add(end, step) : sub(end, step), step, long ? 'ceil' : 'floor'),
    line: Stop | null = at && far !== null ? { at, from: near, to: far, step, set: askStop } : null,
    size = `${figure(r.size)} ${coin(p)}`,
    exit = long ? 'Sells' : 'Buys',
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
        <h1>{holds(hour)}</h1>
        <p>The next ten minutes are hidden.</p>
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
      <Pane className="tn-ask" label={pulls ? 'Where does the stop stand?' : 'What do you do?'} r={14}>
        {pulls && at ? (
          <>
            <div className="tn-q">
              <h2 ref={say} tabIndex={-1}>
                Where does your stop stand?
              </h2>
              <small role={fault ? 'alert' : 'status'}>{fault || (busy ? 'Running the ten minutes…' : 'Pull the line')}</small>
            </div>
            <div className="tn-pick">
              <button type="button" aria-label="Lower the stop" disabled={busy} onClick={() => move('floor')}>
                −
              </button>
              <output aria-live="polite">{figure(at)}</output>
              <button type="button" aria-label="Raise the stop" disabled={busy} onClick={() => move('ceil')}>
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
                Set this stop
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="tn-q">
              <h2 ref={say} tabIndex={-1}>
                What do you do?
              </h2>
              <small role={fault ? 'alert' : 'status'}>
                {fault || (busy ? 'Running the ten minutes…' : 'Your own money is not in it')}
              </small>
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
              {Choice('stop', 'Set a stop', () => pull(true), [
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
