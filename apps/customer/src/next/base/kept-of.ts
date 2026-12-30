/** Protected money, as Search leads there. Who never heard the name types what they want: that nobody can take all of it. */
import type { Plug } from '../plug.ts';
import type { Place } from './command/rows.ts';
import type { Visit } from './house.ts';

export const KEPT_TITLE = 'Protected money';
/** What its door says to who has none yet. */
export const KEPT_DOOR = 'Protect your money';
export const KEPT_CALLED = [
  KEPT_DOOR,
  'protect money',
  'protection',
  'protected',
  'protected account',
  'keep my money safe',
  'secure my money',
  'daily limit on my money',
];
export const KEPT_ALSO = 'safe friends guardians heir inheritance passkey theft stolen hacked recover recovery lost key everyday wallet';

/** Null wherever it is switched off, and as long as nobody knows. */
export function keptPlace(plug: Pick<Plug, 'protected'>, visit: (to: Visit) => void): Place | null {
  const part = plug.protected,
    here = part?.here.read();
  if (!part || !here || !('value' in here) || !here.value) return null;
  const own = part.accounts.read(),
    has = 'value' in own ? own.value.length > 0 : null;
  return {
    id: 'kept',
    title: KEPT_TITLE,
    called: KEPT_CALLED,
    whole: KEPT_CALLED,
    also: KEPT_ALSO,
    now: () =>
      has ? 'What is in it, what may leave today, and who can help.' : 'Then whoever has your wallet’s key can’t take all of it at once.',
    kind: 'room',
    // Until it is known whether they have one, the account page says so itself.
    go: () => visit({ room: 'account', ...(has === null ? {} : { part: has ? 'kept:kept money' : 'kept:protect' }) }),
  };
}
