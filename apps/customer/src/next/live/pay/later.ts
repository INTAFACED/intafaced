/** The same contract while its file is still on the way. Whoever watches whether it is here fetches it; nobody who isn't signed in does. */
import type { Pay, PayCame } from '../../plug/pay';
import type { Known, Live, Refused } from '../../plug';
import type { Later } from '../later';
import { cameLink, forgetLink, letLinkGo } from './link';
import { derive, type Store } from '../store';

const LOST: Refused = {
  refused: 'next.not_loaded',
  words: 'A part of the app didn’t load, so nothing was sent. Reload the page and try again.',
};
/** `may`: somebody is signed in, and the front door says that the service runs. */
export function payLater(pay: Later<Pay>, may: Store<boolean>): Pay {
  const work = async <T>(go: (now: Pay) => Promise<T>): Promise<T | Refused> => {
    const now = pay.here() ?? (await pay.get().catch(() => null));
    return now ? go(now) : LOST;
  };
  const outcome = async (go: (now: Pay) => ReturnType<Pay['ask']>): ReturnType<Pay['ask']> => {
    const o = await work(go);
    return 'refused' in o ? { result: 'refused', code: o.refused, words: o.words } : o;
  };
  const coming = pay.live((now) => now.came),
    runs = pay.live((now) => now.here),
    here = derive((get): Known<boolean> => (pay.here() || get(may) ? get(runs) : { is: 'known', value: false, at: 0 }));
  /** Home and Search read these for everybody. Where the service doesn't run, neither its file nor an answer is asked for. */
  const once = <T>(pick: (now: Pay) => Live<T>): Live<T> => {
    const all = pay.live(pick);
    return derive((get): Known<T> => {
      const runs = get(here);
      return 'value' in runs && runs.value ? get(all) : { is: 'loading' };
    });
  };
  return {
    here,
    now: once((now) => now.now),
    people: once((now) => now.people),
    items: once((now) => now.items),
    elsewhere: once((now) => now.elsewhere),
    // Nearly nobody opens the app with a link, and nobody else fetches the file for it.
    came: derive((get): Known<PayCame | null> => (get(cameLink) ? get(coming) : { is: 'known', value: null, at: 0 })),
    look: (draft) => pay.here()?.look(draft) ?? [],
    find: (handle) => work((now) => now.find(handle)),
    review: (draft) => work((now) => now.review(draft)),
    act: (item, what) => work((now) => now.act(item, what)),
    send: (reviewed, agreed) => outcome((now) => now.send(reviewed, agreed)),
    again: (item) => outcome((now) => now.again(item)),
    ask: (draft) => outcome((now) => now.ask(draft)),
    collect: () => outcome((now) => now.collect()),
    leave: (draft) => pay.here()?.leave(draft),
    forget: forgetLink,
    shown: letLinkGo,
  };
}
