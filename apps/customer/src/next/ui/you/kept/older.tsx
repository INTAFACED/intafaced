/** An account that was set up before we knew better goes on as it is. Here it says so, in the words of the setting that changes it. */
import type { JSX } from 'react';
import { limited } from '../../../base/protected-said.ts';
import type { Account, Offer } from '../../../plug/protected.ts';
import { twoAlone } from './ends.ts';

export function Older({ account, offer }: { account: Account; offer: Offer }): JSX.Element | null {
  const friends = account.guardians.length ? twoAlone(account.need, offer.waits) : '',
    coins = limited(account);
  return (
    <>
      {friends ? (
        <p className="y-say" role="note">
          <b>{account.guardians.length} friends on this account.</b> {friends} Add them under Friends.
        </p>
      ) : null}
      {coins.length > 1 ? (
        <p className="y-say" role="note">
          <b>
            {coins.length} coins have a daily limit: {coins.join(', ')}.
          </b>{' '}
          Each can be withdrawn up to its own limit every day. Keep one, and set the others to 0 under Daily limit.
        </p>
      ) : null}
    </>
  );
}
