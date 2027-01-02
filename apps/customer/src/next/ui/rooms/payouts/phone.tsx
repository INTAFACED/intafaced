/** The payout desk on the phone: what waits first, then the desk. A new list or one payout takes the whole page. */
import type { JSX } from 'react';
import type { PayoutsPart } from '../../../plug/rooms/payouts.ts';
import { Hold } from '../../glass/hold.tsx';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { TestMoney } from '../test-money.tsx';
import { ApprovesFor, Desk, Join, List, New, Payout, useRoom, useSignedIn } from './parts.tsx';
import { TELLS } from './words.ts';

export function PayoutsPhone(props: ScreenProps<PayoutsPart>): JSX.Element {
  const user = useSignedIn(props.engine);
  return user ? (
    <Mine key={user} {...props} />
  ) : (
    <Pane className="po-main" label="Payout desk">
      <p className="rk-note">{props.at.startsWith('join/') ? 'Sign in to see who asks you to approve their payouts.' : TELLS}</p>
      <button type="button" className="press" onClick={props.door}>
        Sign in
      </button>
    </Pane>
  );
}
function Mine({ engine, at, to }: ScreenProps<PayoutsPart>): JSX.Element {
  const [kind = '', code = ''] = at.split('/'),
    { room, unread, old } = useRoom(engine);
  if (kind === 'join' || !room)
    return (
      <Pane className="po-main" label="Payout desk">
        {kind === 'join' ? (
          <Join key={code} engine={engine} code={code} to={to} />
        ) : (
          <p className="rk-note">{unread ?? 'Loading your payout desk'}</p>
        )}
      </Pane>
    );
  if (kind && (kind !== 'new' || room.desk))
    return (
      <Pane className="po-main" label="Payout">
        {kind === 'new' ? (
          <New engine={engine} to={to} />
        ) : (
          <Payout
            key={kind}
            engine={engine}
            id={kind}
            room={room}
            to={to}
            hold={({ off, go, words }) => (
              <Hold off={off} go={go} thumb>
                {words}
              </Hold>
            )}
          />
        )}
        <TestMoney />
      </Pane>
    );
  const list =
    room.payouts.length || room.approvesFor.length ? (
      <Pane label="Payouts">
        <div className="ttl">
          <h2>Payouts</h2>
        </div>
        {old ? <p className="rk-warn po-pad">No answer right now. This is the last we heard.</p> : null}
        <ApprovesFor room={room} />
        <List room={room} to={to} />
      </Pane>
    ) : null;
  return (
    <>
      {room.desk ? null : list}
      <Pane className="po-main" label="Your desk">
        <Desk engine={engine} room={room} to={to} />
        <TestMoney />
      </Pane>
      {room.desk ? list : null}
    </>
  );
}
