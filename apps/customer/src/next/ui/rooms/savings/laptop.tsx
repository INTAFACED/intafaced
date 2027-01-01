/** Savings on the laptop: what there is and the switch, beside it what moved and a bad day to try out. */
import type { JSX } from 'react';
import type { SavingsPart } from '../../../plug/rooms/savings.ts';
import { Title } from '../../glass/parts.tsx';
import { Pane } from '../../glass/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { BadDay, isAsking, Level, Moves, State, Tells, There, useSavings } from './parts.tsx';

export function Savings({ engine, door }: ScreenProps<SavingsPart>): JSX.Element {
  const is = useSavings(engine),
    { now } = is;
  if (!is.user)
    return (
      <div className="sv one">
        <Pane className="sv-main" label="Savings">
          <Tells>
            <button type="button" className="press" onClick={door}>
              Sign in
            </button>
          </Tells>
        </Pane>
      </div>
    );
  if (!now)
    return (
      <div className="sv one">
        <Pane className="sv-main" label="Savings">
          <p className="rk-note">{is.unread ?? 'Loading savings'}</p>
        </Pane>
      </div>
    );
  const never = now.state === 'off' && now.moves.length === 0;
  return (
    <div className="sv">
      <Pane className="sv-main" label="Savings">
        {never ? <Tells /> : <There is={is} now={now} old={is.old} />}
        <State now={now} />
        {isAsking(now) ? <Level key={now.plan?.keep ?? 'off'} is={is} engine={engine} now={now} /> : null}
        {never && is.bad ? (
          <p className="rk-warn" role="alert">
            {is.bad}
          </p>
        ) : null}
      </Pane>
      <div className="sv-side">
        <Pane label="Deposits and withdrawals">
          <Title>Deposits and withdrawals</Title>
          <Moves now={now} />
        </Pane>
        {now.practiceDay === null || never ? null : (
          <Pane label="Simulate">
            <Title>Simulate</Title>
            <BadDay is={is} engine={engine} now={now} />
          </Pane>
        )}
      </div>
    </div>
  );
}
