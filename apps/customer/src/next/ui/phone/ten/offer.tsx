/**
 * What the phone shows whoever has no account yet, first of all: one real trade of a recorded hour, and the ten minutes after it that nobody has
 * shown them. Whoever has seen how it ended finds it again at the end of Home. Every size, price and time is read from the loaded session.
 */
import { useContext, useEffect, useLayoutEffect, useState, type JSX } from 'react';
import { FIRST, recordedDone, recordedOffered, recordedOnPhone, recordedSession } from '../../../base/recorded.ts';
import { FIRST_WORDS, coin, figure, holds, whenOf } from '../../../base/recorded-words.ts';
import { stopNoun } from '../../../base/stop-words.ts';
import { dayHeading } from '../../../base/shared.ts';
import { useLive } from '../../../base/use-live.ts';
import { WholeWords } from '../../../base/whole-words.tsx';
import type { Live, Plug } from '../../../plug.ts';
import type { ReplayPosition, ReplayScenarioPublic } from '../../../plug/replay.ts';
import { What } from '../../first/what.tsx';
import { Face, HouseIs } from '../../columns/kit.tsx';
import { cash, tone } from '../../columns/figure.ts';
import { Pane } from '../pool.tsx';
import { carry } from './carry.ts';
import { later, Waits } from '../../columns/later.tsx';
import { TenRoom } from './way.ts';
import './ten.css';

const Chart = later<{ of: ReplayScenarioPublic; position: ReplayPosition }>(() => import('./hour.tsx').then((m) => m.Hour));
const NOT_HERE = { is: 'unknown', why: '' } as const,
  NONE: Live<ReplayScenarioPublic> = { read: () => NOT_HERE, watch: () => () => {} };
export interface Ten {
  readonly hour: ReplayScenarioPublic;
  readonly position: ReplayPosition;
}
/** `first`: it stands above everything else, also while it is still on its way. `again`: they have seen how it ended. */
export function useTen(plug: Plug, visits: boolean): { first: boolean; ten: Ten | null; again: boolean } {
  const [done, know] = useState(recordedDone),
    wants = visits && !!plug.replay && recordedOnPhone() && (done || recordedOffered()),
    session = useLive(wants ? recordedSession(plug.replay!) : NONE);
  // Home is only out of sight while they decide: back here it is no longer put in front of them.
  useLayoutEffect(() => know(recordedDone()), []);
  const hour = 'value' in session ? session.value : null,
    position = hour?.positions.find((x) => x.symbol === hour.primaryMarket) ?? hour?.positions[0],
    ten = hour && position ? { hour, position } : null;
  return { first: wants && !done && (ten !== null || session.is === 'loading'), ten, again: wants && done };
}

const take = (house: { leave?: ((to: { room: 'desk'; part: string }) => void) | undefined }, id: string): void => {
  carry();
  house.leave?.({ room: 'desk', part: id });
};

/** The words, the frame and the button stand from the first moment, and the button works. The chart and the figure come into places kept for them. */
export function Offer({
  ten,
  own,
}: {
  ten: Ten | null;
  /** To the field for an account they have elsewhere. */ own: () => void;
}): JSX.Element {
  const house = useContext(HouseIs),
    chart = Chart.useWay(true),
    Hour = chart.is,
    [late, wait] = useState(false),
    [waited] = useState(!ten);
  useEffect(() => {
    if (ten) TenRoom.near();
    if (ten && Hour) return;
    const timer = setTimeout(() => wait(true), 1_200);
    return () => clearTimeout(timer);
  }, [ten, Hour]);
  return (
    <Pane className={waited ? 'tn-offer tn-came' : 'tn-offer'} label="A recorded trade">
      <What />
      <small className="tn-when">{whenOf(ten?.hour ?? FIRST_WORDS)} · Recorded prices</small>
      <h2>
        <WholeWords>{ten ? holds(ten.hour) : FIRST_WORDS.holds}</WholeWords>
      </h2>
      <p>The next ten minutes are hidden.</p>
      {ten && Hour ? (
        <Hour of={ten.hour} position={ten.position} />
      ) : (
        <div className="tn-hour">
          {chart.failed ? <Waits way={chart} /> : <p role="status">{late ? 'The chart is on its way…' : ''}</p>}
        </div>
      )}
      <div className="tn-now">
        <span>Unrealized PnL</span>
        {ten ? <b className={tone(ten.hour.openProfit)}>{cash(ten.hour.openProfit, true)}</b> : <b aria-hidden>&nbsp;</b>}
      </div>
      <button type="button" className="press tn-take" onClick={() => take(house, ten?.hour.id ?? FIRST)}>
        Take over this trade
      </button>
      <button type="button" className="tn-own" onClick={own}>
        Use my own trades
      </button>
    </Pane>
  );
}

/** They have done it. It is here for whoever wants it, and nobody is asked. */
export function Again({ ten }: { ten: Ten }): JSX.Element {
  const house = useContext(HouseIs);
  return (
    <Pane as="button" className="tn-again" press={() => take(house, ten.hour.id)}>
      <Face of={coin(ten.position)} />
      <span>
        <b>{dayHeading(ten.hour.startMs, 'device')} again</b>
        <small>
          {figure(ten.position.size)} {coin(ten.position)}, no {stopNoun(ten.position.side)}, ten minutes
        </small>
      </span>
      <i aria-hidden>→</i>
    </Pane>
  );
}
