/** The payout desk on the laptop: the desk, a new list or one payout, and beside it every payout they pay or approve. */
import type { JSX } from 'react';
import type { PayoutsPart } from '../../../plug/rooms/payouts.ts';
import { Hold } from '../../glass/hold.tsx';
import { Title } from '../../glass/parts.tsx';
import { Pane } from '../../glass/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { TestMoney } from '../test-money.tsx';
import { ApprovesFor, Desk, Join, List, New, Payout, useRoom, useSignedIn } from './parts.tsx';
import { TELLS } from './words.ts';

export function Payouts(props: ScreenProps<PayoutsPart>): JSX.Element {
  const user = useSignedIn(props.engine);
  return user ? (
    <Mine key={user} {...props} />
  ) : (
    <div className="po one">
      <Pane className="po-main" label="Payout desk">
        <h2>Payout desk</h2>
        <p className="rk-note">{props.at.startsWith('join/') ? 'Sign in to see who asks you to approve their payouts.' : TELLS}</p>
        <button type="button" className="press" onClick={props.door}>
          Sign in
        </button>
      </Pane>
    </div>
  );
}
function Mine({ engine, at, to }: ScreenProps<PayoutsPart>): JSX.Element {
  const [kind = '', code = ''] = at.split('/'),
    { room, unread, old } = useRoom(engine);
  if (!room || kind === 'join')
    return (
      <div className="po one">
        <Pane className="po-main" label="Payout desk">
          {kind === 'join' ? (
            <Join key={code} engine={engine} code={code} to={to} />
          ) : (
            <p className="rk-note">{unread ?? 'Loading your payout desk'}</p>
          )}
        </Pane>
      </div>
    );
  return (
    <div className="po">
      <Pane className="po-main" label="Payout desk">
        {kind === 'new' && room.desk ? (
          <New engine={engine} to={to} />
        ) : kind && kind !== 'new' ? (
          <Payout
            key={kind}
            engine={engine}
            id={kind}
            room={room}
            to={to}
            hold={({ off, go, words }) => (
              <Hold off={off} go={go}>
                {words}
              </Hold>
            )}
          />
        ) : (
          <Desk engine={engine} room={room} to={to} />
        )}
        <TestMoney />
      </Pane>
      <Pane className="po-side" label="Payouts">
        <Title>Payouts</Title>
        {old ? <p className="rk-warn po-pad">No answer right now. This is the last we heard.</p> : null}
        <ApprovesFor room={room} />
        <List room={room} to={to} on={kind} />
      </Pane>
    </div>
  );
}
