/**
 * Somebody's own account while its file is still on the way (`index.ts`): the rooms that show it ask for the file. Their settings, the wallet question, how
 * alerts reach them, and signing out are here from the start and never wait for it.
 */
import type { ApiClient } from '../../../shared/api';
import type { Answer, PersonHere, PersonOrder } from '../../plug/person';
import type { Later } from '../later';
import { perKey, type Store } from '../store';
import { pick, picking } from '../wallet';
import { can } from './can';
import type { createPerson } from './index';
import { leave } from './leave';
import { refused, UNANSWERED } from './parts';
import type { MakeOwn } from './reads';
import type { createSettings } from './settings';
import { createTelling, createTold } from './told';

export type Whole = ReturnType<typeof createPerson>;
const COMES = 'This is still loading. Try again in a moment.';
const LOST = 'A part of the app didn’t load, so nothing was changed. Reload the page and try again.';

export function personLater(
  person: Later<Whole>,
  deps: {
    readonly api: () => ApiClient;
    readonly userId: Store<string | null>;
    readonly own: MakeOwn;
    readonly settings: ReturnType<typeof createSettings>;
  },
): Whole & Pick<Required<PersonHere>, 'telling' | 'settings'> {
  const { api, userId, own, settings } = deps;
  const { here, live } = person;
  const ask = (): void => void person.get().catch(() => undefined);
  /** What somebody asks for belongs to them, also when another account is open by the time the file is here. */
  const work = async <T>(go: (now: Whole) => Promise<T>): Promise<T | Answer> => {
    const there = here();
    // Some of it opens a window of the browser, which it allows only right at the press.
    if (there) return go(there);
    const user = userId.read();
    const now = await person.get().catch(() => null);
    if (!now) return refused('not_loaded', LOST);
    return userId.read() === user ? go(now) : refused('other_account', 'Another account is open now. Nothing was changed.');
  };
  const lines = perKey((id) => live((now) => now.letters.lines(id)));
  const order = (what: PersonOrder): Promise<Answer> => {
    const user = userId.read();
    if (here()) return work((now) => now.do(what));
    if (what.do === 'set') return Promise.resolve(settings.set(what.settings));
    if (what.do === 'sign out' && user !== null) return leave(api(), user).catch(() => UNANSWERED);
    return work((came) => came.do(what));
  };
  return {
    me: live((now) => now.me),
    standing: live((now) => now.standing),
    security: live((now) => now.security),
    devices: live((now) => now.devices),
    reach: live((now) => now.reach),
    happened: live((now) => now.happened),
    keys: live((now) => now.keys!),
    wallets: live((now) => now.wallets!),
    traders: live((now) => now.traders!),
    telling: createTelling(createTold(own, api), userId),
    settings: settings.now,
    picking: { read: picking.read, watch: picking.watch, set: pick },
    letters: {
      list: live((now) => now.letters.list),
      lines,
      write: (about, words) => work((now) => now.letters.write(about, words)),
      answer: (id, words) => work((now) => now.letters.answer(id, words)),
      settle: (id) => work((now) => now.letters.settle(id)),
    },
    async closing() {
      const now = here() ?? (await person.get().catch(() => null));
      return now ? now.closing!() : { no: LOST };
    },
    can: (what) => can(what, userId.read() !== null),
    before(what) {
      const now = here();
      if (now) return now.before(what);
      ask();
      return { refused: COMES, takes: [] };
    },
    do: order,
    prove: (one, proof) => work((now) => now.prove(one, proof)),
    again: (one) => work((now) => now.again(one)),
    over: (one) => here()?.over(one),
  };
}
