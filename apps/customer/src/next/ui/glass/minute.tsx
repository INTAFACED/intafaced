/**
 * The same door on Home: one real trade of a recorded hour, and the ten minutes after it that nobody has shown them. It stands where the market of the
 * day stands otherwise, for whoever has no account and hasn't seen how it ended. The words and the button stand from the first moment.
 */
import { useContext, useLayoutEffect, useState, type JSX } from 'react';
import { FIRST, recordedDone, recordedOn, recordedSession } from '../../base/recorded.ts';
import { FIRST_WORDS, holds, whenOf } from '../../base/recorded-words.ts';
import { useLive } from '../../base/use-live.ts';
import type { Live, Plug } from '../../plug.ts';
import type { ReplayScenarioPublic } from '../../plug/replay.ts';
import { HouseIs, cash, tone } from '../columns/kit.tsx';
import { Hour } from '../phone/ten/hour.tsx';
import './minute.css';

const NOT_HERE = { is: 'unknown', why: '' } as const,
  NONE: Live<ReplayScenarioPublic> = { read: () => NOT_HERE, watch: () => () => {} };

/** Undefined: it isn't offered here. Null: it is on its way. */
export function useMinute(plug: Plug, visits: boolean): ReplayScenarioPublic | null | undefined {
  const wants = visits && !!plug.replay && recordedOn(),
    session = useLive(wants ? recordedSession(plug.replay!) : NONE),
    [done, know] = useState(recordedDone);
  // Home is only out of sight while they decide: back here it is no longer put in front of them.
  useLayoutEffect(() => know(recordedDone()), []);
  if (!wants || done) return undefined;
  return 'value' in session ? session.value : session.is === 'loading' ? null : undefined;
}

export function Minute({ of: s }: { of: ReplayScenarioPublic | null }): JSX.Element {
  const house = useContext(HouseIs),
    position = s?.positions.find((x) => x.symbol === s.primaryMarket) ?? s?.positions[0];
  return (
    <section className="mn" aria-label="A recorded trade">
      <div className="mn-words">
        <div>
          <small>{whenOf(s ?? FIRST_WORDS)} · Recorded prices</small>
          <h2>{s ? holds(s) : FIRST_WORDS.holds}</h2>
          <p>The next ten minutes are hidden. What do you do?</p>
        </div>
        {s ? (
          <span className="mn-now">
            Open P&amp;L <b className={tone(s.openProfit)}>{cash(s.openProfit, true)}</b>
          </span>
        ) : null}
      </div>
      {s && position ? <Hour of={s} position={position} /> : <div className="tn-hour" />}
      <button type="button" className="press" onClick={() => house.leave?.({ room: 'desk', part: s?.id ?? FIRST })}>
        Take over this trade
      </button>
    </section>
  );
}
