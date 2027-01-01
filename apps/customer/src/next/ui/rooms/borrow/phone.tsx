/** Borrow on the phone: one page, what is owed first, then the way back. */
import type { JSX } from 'react';
import { sign } from '../../../base/dec.ts';
import type { BorrowPart } from '../../../plug/rooms/borrow.ts';
import { Pane } from '../../phone/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Back, Bad, Lend, Sold, Tells, There, useBorrow } from './parts.tsx';
import { ToPay } from './to-pay.tsx';
import { theirs } from './words.ts';

export function BorrowPhone({ engine, door }: ScreenProps<BorrowPart>): JSX.Element {
  const is = useBorrow(engine),
    { now } = is;
  if (!is.user || !now)
    return (
      <Pane className="sv-main" label="Borrow">
        {is.user ? (
          <p className="rk-note">{is.unread ?? 'Loading loan details'}</p>
        ) : (
          <Tells>
            <button type="button" className="press" onClick={door}>
              Sign in
            </button>
          </Tells>
        )}
      </Pane>
    );
  const owes = sign(now.owed) > 0;
  return (
    <>
      <Pane className="sv-main" label="Borrow">
        {owes ? <There now={now} old={is.old} /> : <Tells isSaid={theirs(now).length > 0} />}
        <Sold engine={engine} />
        {owes ? <Bad is={is} /> : null}
        {owes ? null : <Lend is={is} engine={engine} now={now} />}
        {owes ? null : <Bad is={is} />}
      </Pane>
      {owes ? (
        <>
          <Pane label="Repay">
            <div className="ttl">
              <h2>Repay</h2>
            </div>
            <Back is={is} engine={engine} now={now} />
          </Pane>
          <Pane className="sv-main" label="Borrow more">
            <Lend is={is} engine={engine} now={now} />
          </Pane>
        </>
      ) : null}
      <Pane className="sv-main" label="Loan at checkout">
        <ToPay engine={engine} />
      </Pane>
    </>
  );
}
