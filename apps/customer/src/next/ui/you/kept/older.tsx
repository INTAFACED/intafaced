/** An account that was set up before we knew better goes on as it is. Here it says so, in the words of the setting that changes it. */
import type { JSX } from 'react';
import type { Account, Offer } from '../../../plug/protected.ts';
import { twoAlone } from './ends.ts';

export function Older({ account, offer }: { account: Account; offer: Offer }): JSX.Element | null {
  const friends = account.guardians.length ? twoAlone(account.need, offer.waits) : '';
  if (!friends) return null;
  return (
    <p className="y-say" role="note">
      <b>{account.guardians.length} friends on this account.</b> {friends} Add them under Friends.
    </p>
  );
}
