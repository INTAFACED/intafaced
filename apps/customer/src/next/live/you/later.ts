/**
 * Somebody's own account while its file is still on the way (`index.ts`): the rooms that show it ask for the file. Their settings, the wallet question, how
 * alerts reach them, and signing out are here from the start and never wait for it.
 */
import type { ApiClient } from '../../../shared/api';
import type { Answer, PersonHere, PersonOrder } from '../../plug/person';
import type { Later } from '../later';
import { still } from '../../base/known';
import { perKey, type Store } from '../store';
import { pick, picking } from '../wallet';
import type { Acts } from './acts';
import { can } from './can';
import type { Whole } from './index';
import { leave } from './leave';
import { refused, UNANSWERED } from './parts';
import type { MakeOwn } from './reads';
import type { createSettings } from './settings';
import { createTelling, createTold } from './told';

const COMES = 'This is still loading. Try again in a moment.';
const LOST = 'Part of the app didn’t load. Nothing changed. Reload the page and try again.';

export function personLater(
  person: Later<Whole>,
  acts: Later<Acts>,
  deps: {
    readonly api: () => ApiClient;
    readonly userId: Store<string | null>;
    readonly own: MakeOwn;
    readonly settings: ReturnType<typeof createSettings>;
  },
): PersonHere & Pick<Required<PersonHere>, 'letters' | 'telling'> {
  const { api, userId, own, settings } = deps;
  const { live } = person;
  /** What somebody asks for belongs to them, also when another account is open by the time the file is here. */
  const work = async <T, P>(part: Later<P>, go: (now: P) => Promise<T>): Promise<T | Answer> => {
    const there = part.here();
    // Some of it opens a window of the browser, which it allows only right at the press.
    if (there) return go(there);
    const user = userId.read();
    const now = await part.get().catch(() => null);
    if (!now) return refused('not_loaded', LOST);
    return userId.read() === user ? go(now) : refused('other_account', 'Another account is open now. Nothing was changed.');
  };
  const lines = perKey((id) => live((now) => now.letters.lines(id))),
    rated = perKey((id) => live((now) => now.letters.rated(id)));
  const order = (what: PersonOrder): Promise<Answer> => {
    const user = userId.read();
    if (acts.here()) return work(acts, (now) => now.do(what));
    if (what.do === 'set') return Promise.resolve(settings.set(what.settings));
    if (what.do === 'sign out' && user !== null) return leave(api()).catch(() => UNANSWERED);
    return work(acts, (now) => now.do(what));
  };
  return {
    me: live((now) => now.me),
    standing: live((now) => now.standing),
    security: live((now) => now.security),
    devices: live((now) => now.devices),
    reach: live((now) => now.reach),
    happened: live((now) => now.happened),
    keys: live((now) => now.keys),
    inviting: live((now) => now.inviting),
    wallets: live((now) => now.wallets),
    traders: live((now) => now.traders),
    telling: createTelling(createTold(own, api), userId),
    settings: settings.now,
    picking: { read: picking.read, watch: picking.watch, set: pick },
    letters: {
      list: live((now) => now.letters.list),
      lines,
      write: (about, words) => work(person, (now) => now.letters.write(about, words)),
      answer: (id, words) => work(person, (now) => now.letters.answer(id, words)),
      settle: (id) => work(person, (now) => now.letters.settle(id)),
      rated,
      rate: (id, helped) => work(person, (now) => now.letters.rate(id, helped)),
    },
    data: () => import('./my-data').then((it) => it.myData(api(), userId.read)),
    leftStanding: () => import('./left-standing').then((it) => it.leftStanding(api())),
    async closing() {
      const now = acts.here() ?? (await acts.get().catch(() => null));
      return now ? now.closing() : { no: LOST };
    },
    ready: acts.live(() => still({ is: 'known', value: true, at: 0 })),
    can: (what) => can(what, userId.read() !== null),
    before(what) {
      const now = acts.here();
      if (now) return now.before(what);
      if (what.do === 'sign out' || what.do === 'set') return { refused: null, takes: [] };
      void acts.get().catch(() => undefined);
      return { refused: COMES, takes: [] };
    },
    do: order,
    prove: (one, proof) => work(acts, (now) => now.prove(one, proof)),
    again: (one) => work(acts, (now) => now.again(one)),
    over: (one) => acts.here()?.over(one),
  };
}
