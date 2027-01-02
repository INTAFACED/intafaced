/** An account that was set up before we knew better goes on as it is. Here it says so, in the words of the setting that changes it. */
import type { JSX } from 'react';
import { everydayShows, limited, ONLY_MAIN_SHOWS } from '../../../base/protected-said.ts';
import type { Account, Offer } from '../../../plug/protected.ts';
import { twoAlone } from './ends.ts';
import { Order } from './order.tsx';
import { at } from './rescue.tsx';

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

/**
 * Until when what the everyday wallet pays keeps the heir out, and the one press of the main key that begins that time anew. Nothing where there is no heir, no
 * everyday wallet, or no such time.
 */
export function Active({ account, phone }: { account: Account; phone: boolean }): JSX.Element | null {
  const until = account.heir?.everydayShows;
  if (!account.heir || account.heir.opens || account.everyday === null || until === undefined) return null;
  const shows = everydayShows(account);
  return (
    <div role="note">
      <p className={shows ? 'y-say' : 'y-wrong'}>
        {shows ? (
          `Your everyday wallet shows that you are active until ${at(until)}.`
        ) : (
          <>
            <b>{ONLY_MAIN_SHOWS}</b> Without your main key, your heir can claim the account{' '}
            {account.heir.from <= account.now ? 'now' : `from ${at(account.heir.from)}`}.
          </>
        )}
      </p>
      {account.key === 'main' || account.key === 'wallet' ? (
        <Order order={{ do: 'alive', account: account.address }} look="I’m active" hold="Hold to show you are active" phone={phone} quiet />
      ) : null}
    </div>
  );
}
