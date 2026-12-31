/** What goes on beside the trades of the account, read once for every screen, and the verdict "Can I walk away?" with it. */
import { alsoNow, alsoOf, alsoWords, staysBeside, walkBeside } from '../base/also';
import type { Known, Live } from '../plug';
import type { AlonePart, AloneRun } from '../plug/alone';
import type { Also } from '../plug/also';
import type { FromWallet } from '../plug/from-wallet';
import type { NextDoor } from '../plug/next-door';
import type { Pay } from '../plug/pay';
import type { Leaving } from '../plug/waits';
import { hadNoIdea, ideaAccounts } from './money/ideas';
import { owner, userId } from './services';
import { derive, has, type Get } from './store';

interface Parts {
  readonly alone: Pick<AlonePart, 'runs'>;
  readonly fromWallet: Pick<FromWallet, 'here' | 'items'>;
  readonly pay: Pick<Pay, 'here' | 'items'>;
  /** The services that run beside the app. */
  readonly rooms: Live<readonly NextDoor[]>;
}
const NONE: readonly AloneRun[] = [];
/**
 * Their ideas. Somebody without one isn't asked for them every few seconds: the read of the total, once a minute, says that there is none. Until it has
 * said so, or when it fails, that is what is passed on, and never "none".
 */
function ideasNow(get: Get, runs: Live<readonly AloneRun[]>): Known<readonly AloneRun[]> {
  const user = get(userId);
  if (user === null) return { is: 'known', value: NONE, at: 0 };
  const accounts = get(ideaAccounts);
  if (has(accounts) && accounts.value.length === 0) return { is: accounts.late ? 'old' : 'known', value: NONE, at: accounts.at };
  if (!has(accounts) && hadNoIdea(user)) return accounts.missing === 'loading' ? { is: 'loading' } : { is: 'unknown', why: accounts.why };
  return get(runs);
}
export const ownIdeas = ({ runs }: Pick<AlonePart, 'runs'>): Live<readonly AloneRun[]> =>
  derive<Known<readonly AloneRun[]>>((get) => ideasNow(get, runs));
const NOTHING: Also = alsoNow(undefined);
export function createAlso({ alone, fromWallet, pay, rooms }: Parts): Live<Also> {
  let last: { readonly said: string; readonly value: Also } | null = null;
  return derive<Known<Also>>((get: Get) => {
    const user = get(userId);
    if (user === null) return { is: 'known', value: NOTHING, at: 0 };
    /** Undefined: that service doesn't run here. Whether it does has to be read first, so until then nobody says that nothing of it goes on. */
    const of = <T>(name: string, here: Live<boolean>, items: Live<readonly T[]>): Known<readonly T[]> | undefined => {
      const is = get(here);
      if ('value' in is && is.value) return get(items);
      const beside = get(rooms);
      if (!('value' in beside)) return beside;
      return beside.is === 'old' && beside.value.some((one) => one.name === name) ? get(items) : undefined;
    };
    const wallet = get(owner).address !== null ? of('onchain', fromWallet.here, fromWallet.items) : undefined;
    const pays = of('people-pay', pay.here, pay.items);
    const value = alsoOf({
      runs: ideasNow(get, alone.runs),
      hadNone: hadNoIdea(user),
      ...(wallet ? { orders: wallet } : {}),
      ...(pays ? { pays } : {}),
    });
    // The same object while nothing in it changed: a read of every few seconds draws no screen again.
    const said = JSON.stringify(value);
    if (last?.said !== said) last = { said, value };
    return { is: 'known', value: last.value, at: Date.now() };
  });
}

/** What stays when the last page closes, with what goes on beside the exchange's own orders. */
export const withAlso = (leaving: Live<Leaving>, also: Live<Also>): Live<Leaving> =>
  derive<Known<Leaving>>((get) => {
    const [now, there] = [get(leaving), get(also)];
    if (!('value' in now)) return now;
    const { walk, ...rest } = now.value,
      all = alsoNow(there);
    const beside = walkBeside(walk, all);
    const words = [staysBeside(rest.words, all), alsoWords(all)].filter(Boolean).join(' ');
    return { ...now, value: { ...rest, words, ...(beside ? { walk: beside } : {}) } };
  });
