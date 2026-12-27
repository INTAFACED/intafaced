/**
 * The recorded trade in somebody's hand. The chart takes the height that is there, and what they can do lies under the thumb: four choices, none of
 * them advised, and one press decides. A stop is pulled to its place on the chart itself. Then the ten minutes run, and what came of it stands here.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type JSX } from 'react';
import { doneRecorded, outcomeHere, recordedSession, runRecorded, standOn, type Outcome } from '../../../base/recorded.ts';
import { offeredOf } from '../../../base/first-look.ts';
import { holds, whenOf } from '../../../base/recorded-words.ts';
import { still } from '../../../base/known.ts';
import { useLive } from '../../../base/use-live.ts';
import type { Dec, Live } from '../../../plug.ts';
import type { Book } from '../../../plug/copy.ts';
import type { ReplayDecision, ReplayScenarioPublic } from '../../../plug/replay.ts';
import { useKnown } from '../../columns/kit.tsx';
import { Estimated } from '../../replay/estimated.tsx';
import { OutcomeView } from '../../replay/outcome.tsx';
import { toOwnTrades, toRealAccount } from '../../replay/own-trades.ts';
import { Pane } from '../pool.tsx';
import { Ask, type Which } from './ask.tsx';
import { carry, land as arrive } from './carry.ts';
import type { TenProps } from './way.ts';
import '../../replay/replay.css';
import './ten.css';

const NO_BOOKS: Live<readonly Book[]> = still({ is: 'known', value: [], at: 0 });
const NONE: Live<ReplayScenarioPublic> = still({ is: 'unknown', why: 'No recorded trade is here right now.' });

export function TenRoom({ plug, id, part, turn, back }: TenProps): JSX.Element {
  const source = plug.replay ? recordedSession(plug.replay, id ?? undefined) : null,
    session = useLive(source ?? NONE),
    hour = 'value' in session ? session.value : null,
    who = useKnown(plug.who),
    lent = useKnown(plug.copy?.books ?? NO_BOOKS),
    book = who?.as === 'visitor' && lent ? offeredOf(lent)?.id : undefined,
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
  const own = useCallback(() => toOwnTrades(plug, back, true), [plug, back]),
    { copy } = plug,
    real = useMemo(() => (copy && book ? () => toRealAccount(copy, book, back) : undefined), [copy, book, back]);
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
          onReal={real}
          onTryAgain={again}
        />
      ) : (
        <Ask
          hour={hour}
          says={{ holds: holds(hour), asks: 'What do you do?', quiet: 'Your own money is not in it' }}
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
