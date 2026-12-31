/** What goes on beside the trades of the account, read once for every screen, and the verdict "Can I walk away?" with it. */
import { alsoOf, alsoWords, bareIdea } from '../base/also';
import type { Known, Live } from '../plug';
import type { AlonePart, AloneRun } from '../plug/alone';
import type { Also } from '../plug/also';
import type { FromWallet } from '../plug/from-wallet';
import type { Pay } from '../plug/pay';
import type { Leaving, Walk } from '../plug/waits';
import { ideaAccounts } from './money/ideas';
import { owner, userId } from './services';
import { derive, has, type Get } from './store';

interface Parts {
  readonly alone: Pick<AlonePart, 'runs'>;
  readonly fromWallet: Pick<FromWallet, 'here' | 'items'>;
  readonly pay: Pick<Pay, 'here' | 'items'>;
}
/** Their ideas. Somebody without one isn't asked for them every few seconds: the read of the total, once a minute, says that there is none. */
export const ownIdeas = ({ runs }: Pick<AlonePart, 'runs'>): Live<readonly AloneRun[]> =>
  derive<Known<readonly AloneRun[]>>((get) => {
    const accounts = get(ideaAccounts);
    return get(userId) === null || (has(accounts) && accounts.value.length === 0) ? { is: 'known', value: NONE, at: 0 } : get(runs);
  });
const NONE: readonly AloneRun[] = [];
const NOTHING: Also = { ideas: [], ended: [], ideasUnread: false, orders: [], pays: [], unread: [], coming: false };
export function createAlso({ alone, fromWallet, pay }: Parts): Live<Also> {
  let last: { readonly said: string; readonly value: Also } | null = null;
  return derive<Known<Also>>((get: Get) => {
    if (get(userId) === null) return { is: 'known', value: NOTHING, at: 0 };
    // Somebody without an idea isn't asked for their ideas every few seconds: the read of the total, once a minute, says that there is none.
    const accounts = get(ideaAccounts);
    const none = has(accounts) && accounts.value.length === 0;
    const at = (here: Live<boolean>): boolean => {
      const is = get(here);
      return 'value' in is && is.value;
    };
    const wallet = get(owner).address !== null && at(fromWallet.here);
    const value = alsoOf({
      ...(none ? {} : { runs: get(alone.runs) }),
      ...(wallet ? { orders: get(fromWallet.items) } : {}),
      ...(at(pay.here) ? { pays: get(pay.items) } : {}),
    });
    // The same object while nothing in it changed: a read of every few seconds draws no screen again.
    const said = JSON.stringify(value);
    if (last?.said !== said) last = { said, value };
    return { is: 'known', value: last.value, at: Date.now() };
  });
}

/** The verdict about the trades, with what speaks against leaving elsewhere. Undefined: it is still being read, so nobody is told that they can go. */
export function walkBeside(walk: Walk | undefined, also: Also): Walk | undefined {
  if (!walk) return undefined;
  const bare = bareIdea(also);
  // A trade of their own that needs them comes first: this one is said once that is repaired.
  if (bare && walk.is !== 'not yet')
    return { is: 'not yet', words: 'Not yet', line: `Your idea holds ${bare.coin}, and nothing protects it.`, fix: null };
  if (walk.is !== 'go') return walk;
  if (also.unread[0]) return { is: 'cant tell', words: 'I can’t tell', line: `${also.unread[0]} can’t be read right now.`, fix: null };
  return also.coming ? undefined : walk;
}
/** What stays when the last page closes, with what goes on beside the exchange's own orders. */
export const withAlso = (leaving: Live<Leaving>, also: Live<Also>): Live<Leaving> =>
  derive<Known<Leaving>>((get) => {
    const [now, there] = [get(leaving), get(also)];
    if (!('value' in now) || !('value' in there)) return now;
    const { walk, ...rest } = now.value;
    const beside = walkBeside(walk, there.value);
    const words = alsoWords(there.value);
    return { ...now, value: { ...rest, words: words ? `${rest.words} ${words}` : rest.words, ...(beside ? { walk: beside } : {}) } };
  });
