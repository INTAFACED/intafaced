/** Protected money, as Search leads there. Who never heard the name types what they want: that nobody can take all of it. */
import type { Plug } from '../plug.ts';
import type { Place, Row } from './command/rows.ts';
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
  'daily limit of my protected money',
  'a day out of it',
  'friends who bring you back',
];
export const KEPT_ALSO = 'safe friends guardians heir inheritance passkey theft stolen hacked recover recovery lost key everyday wallet';

/** Null wherever it is switched off, and as long as nobody knows. */
export function keptPlace(plug: Pick<Plug, 'protected'>, visit: (to: Visit) => void): Place | null {
  const part = plug.protected,
    here = part?.here.read();
  if (!part || here?.is !== 'known' || !here.value) return null;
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

/** Only for the name of this room. "Am I protected?" still asks about a trade. */
export function unavailableKept(plug: Plug, said: string): Row | null {
  if (said !== 'protected money' && said !== 'protect money' && said !== 'protected account') return null;
  const from = plug.protected?.here;
  if (!from || plug.mode === 'watching' || plug.borrowed || plug.replayAt !== undefined) return null;
  const who = plug.who.read();
  if (who.is !== 'known' || who.value.as !== 'person') return null;
  const here = from.read();
  if (here.is === 'known' && here.value) return null;
  const title =
    here.is === 'known'
      ? 'Protected money isn’t available here.'
      : here.is === 'loading'
        ? 'Checking whether Protected money is available…'
        : 'We can’t check right now whether Protected money is available.';
  return {
    id: 'question',
    title,
    note: '',
    means: 'question|kept|' + here.is,
    word: null,
    thing: { is: 'step' },
    off: null,
    acts: [],
    from,
  };
}
