/** Savings on the phone: one page, what there is first. */
import type { JSX } from 'react';
import type { SavingsPart } from '../../../plug/rooms/savings.ts';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { BadDay, isAsking, Level, Moves, State, Tells, There, useSavings } from './parts.tsx';

const Head = ({ children }: { children: string }): JSX.Element => (
  <div className="ttl">
    <h2>{children}</h2>
  </div>
);
export function SavingsPhone({ engine, door }: ScreenProps<SavingsPart>): JSX.Element {
  const is = useSavings(engine),
    { now } = is;
  if (!is.user || !now)
    return (
      <Pane className="sv-main" label="Savings">
        {is.user ? (
          <p className="rk-note">{is.unread ?? 'Loading savings'}</p>
        ) : (
          <Tells>
            <button type="button" className="press" onClick={door}>
              Sign in
            </button>
          </Tells>
        )}
      </Pane>
    );
  const never = now.state === 'off' && now.moves.length === 0;
  return (
    <>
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
      <Pane label="Deposits and withdrawals">
        <Head>Deposits and withdrawals</Head>
        <Moves now={now} />
      </Pane>
      {now.practiceDay === null || never ? null : (
        <Pane label="Simulate">
          <Head>Simulate</Head>
          <BadDay is={is} engine={engine} now={now} />
        </Pane>
      )}
    </>
  );
}
