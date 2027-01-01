/** The same contract while its file is still on the way. Only somebody who is signed in and opens their account fetches it. */
import { still } from '../../base/known';
import type { Known, Live, Refused } from '../../plug';
import type { Protected, ProtectedOutcome } from '../../plug/protected';
import { asks, UNSENT, type Later } from '../later';
import { derive, type Store } from '../store';

const NO_REASON = still<string | null>({ is: 'known', value: null, at: 0 });

export function protectedLater(part: Later<Protected>, may: Store<boolean>): Protected {
  const work = asks<Protected, Refused>(part, UNSENT);
  const outcome = async (go: (now: Protected) => Promise<ProtectedOutcome>): Promise<ProtectedOutcome> => {
    const out = await work(go);
    return 'refused' in out ? { result: 'refused', code: out.refused, words: out.words } : out;
  };
  const runs = part.live((now) => now.here),
    here = derive((get): Known<boolean> => (get(may) ? get(runs) : { is: 'known', value: false, at: 0 }));
  const reason = part.live((now) => now.shut ?? NO_REASON);
  /** Where it is switched off nothing more than that is asked. */
  const once = <T>(pick: (now: Protected) => Live<T>): Live<T> => {
    const all = part.live(pick);
    return derive((get): Known<T> => {
      const is = get(here);
      return 'value' in is && is.value ? get(all) : { is: 'loading' };
    });
  };
  return {
    here,
    shut: derive((get): Known<string | null> => (get(may) ? get(reason) : { is: 'known', value: null, at: 0 })),
    offer: once((now) => now.offer),
    accounts: once((now) => now.accounts),
    again: () => part.here()?.again(),
    looked: once((now) => now.looked),
    helps: once((now) => now.helps),
    key: once((now) => now.key),
    fuel: once((now) => now.fuel),
    mine: once((now) => now.mine),
    draft: once((now) => now.draft),
    keep: (draft) => part.here()?.keep(draft),
    asked: (request) => once((now) => now.asked(request)),
    find: (typed) => work((now) => now.find(typed)),
    makeKey: () => work((now) => now.makeKey()),
    findKey: () => work((now) => now.findKey()),
    review: (order) => work((now) => now.review(order)),
    send: (reviewed, step) => outcome((now) => now.send(reviewed, step)),
    out: async (reviewed) => part.here()?.out(reviewed) ?? false,
    fill: () => work((now) => now.fill()),
    takesIn: (account) => work((now) => now.takesIn(account)),
    follow: (address) => work((now) => now.follow(address)),
    warn: (address) => work((now) => now.warn(address)),
    drop: (address) => work((now) => now.drop(address)),
    help: (address, name) => work((now) => now.help(address, name)),
    ask: (account, old) => work((now) => now.ask(account, old)),
    vouch: (seen) => outcome((now) => now.vouch(seen)),
  };
}
