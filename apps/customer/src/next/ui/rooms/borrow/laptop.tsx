/** Borrow on the laptop: what is owed and a loan, beside it the way back. */
import type { JSX } from 'react';
import { sign } from '../../../base/dec.ts';
import type { BorrowPart } from '../../../plug/rooms/borrow.ts';
import { Title } from '../../glass/parts.tsx';
import { Pane } from '../../glass/pool.tsx';
import type { ScreenProps } from '../screen.ts';
import { Back, Bad, Lend, Sold, Tells, There, useBorrow } from './parts.tsx';
import { ToPay } from './to-pay.tsx';
import { theirs } from './words.ts';

export function Borrow({ engine, door }: ScreenProps<BorrowPart>): JSX.Element {
  const is = useBorrow(engine),
    { now } = is,
    owes = now !== null && sign(now.owed) > 0;
  return (
    <div className={owes ? 'sv' : 'sv one'}>
      <Pane className="sv-main" label="Borrow">
        {!is.user ? (
          <Tells>
            <button type="button" className="press" onClick={door}>
              Sign in
            </button>
          </Tells>
        ) : !now ? (
          <p className="rk-note">{is.unread ?? 'Loading loan details'}</p>
        ) : (
          <>
            {owes ? <There now={now} old={is.old} /> : <Tells isSaid={theirs(now).length > 0} />}
            <Sold engine={engine} />
            <Lend is={is} engine={engine} now={now} />
            <Bad is={is} />
            <ToPay engine={engine} />
          </>
        )}
      </Pane>
      {now && owes ? (
        <div className="sv-side">
          <Pane label="Repay">
            <Title>Repay</Title>
            <Back is={is} engine={engine} now={now} />
          </Pane>
        </div>
      ) : null}
    </div>
  );
}
