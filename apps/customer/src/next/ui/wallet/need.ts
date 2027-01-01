/** What Home says of the wallet we made with them: somebody asked for a new passkey to it, or there is money in it that this one device alone opens. */
import { cmp } from '../../base/dec.ts';
import { NOT_YET } from '../../base/known.ts';
import { dateWords, timeWords } from '../../base/locale.ts';
import { useLive, usePart } from '../../base/use-live.ts';
import type { Plug } from '../../plug.ts';
import type { Need } from '../columns/trail.ts';
import { isBare } from './ways.tsx';

/** Less than this is asked about only once they have had the wallet for a day: nobody is bothered in their first minute. */
const AT_ONCE = '100';
const A_DAY = 24 * 3_600_000;

/** `away`: what stands there isn't their own account of now. */
export function useWalletNeed(plug: Plug, away: boolean): Need | null {
  const open = plug.person?.picking,
    wallets = useLive((!away && open && plug.person?.wallets) || NOT_YET),
    made = wallets.is === 'known' ? wallets.value.made : null,
    has = usePart(made && isBare(made) ? plug.account : NOT_YET, ({ equity }) =>
      equity === null || cmp(equity, '0') <= 0 ? 'nothing' : cmp(equity, AT_ONCE) < 0 ? 'little' : 'much',
    );
  if (!made || !open || wallets.is !== 'known') return null;
  const its = { market: null, cost: null, page: { k: 'account' }, press: () => open.set(true) } as const;
  if (made.back)
    return {
      ...its,
      id: 'need:wallet:back',
      words: 'Someone asked for a new passkey to your wallet',
      says:
        made.back.step !== 'waits'
          ? 'An email code can open it now'
          : `Possible from ${dateWords(made.back.due, { weekday: 'short', day: 'numeric', month: 'short' })}, ${timeWords(made.back.due, { hour: '2-digit', minute: '2-digit' })}`,
      act: 'Stop or go on',
    };
  if (!isBare(made) || wallets.value.used?.toLowerCase() !== made.address.toLowerCase() || has.is !== 'known') return null;
  if (has.value === 'nothing' || (has.value === 'little' && Date.now() - made.since < A_DAY)) return null;
  return {
    ...its,
    id: 'need:wallet:one way in',
    ...(made.outlives === 'nothing'
      ? { words: 'If you lose this device, your wallet is gone', says: 'Its passkey is the only way in' }
      : // Their passkey may have a copy elsewhere, and nobody told us.
        { words: 'Your wallet may open only with this device', says: 'We don’t know of another way in' }),
    act: 'Add another',
  };
}
