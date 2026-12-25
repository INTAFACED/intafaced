/** The account badge, inbox, wallet selection and settings are used on every opening. */
import type { Known, Live } from '../../plug';
import type { Answer as Said, PersonHere } from '../../plug/person';
import type { ApiClient } from '../../../shared/api';
import { all, has, live, perKeyLately, type Answer, type Get, type Store } from '../store';
import { pick, picking } from '../wallet';
import type { createFull } from './full';
import { createLetterList } from './letter-list';
import { refused } from './parts';
import type { MakeOwn } from './reads';
import { createSettings } from './settings';
import { standing, standingReads } from './standing';
import type { Trading } from './traders';
import { walletList } from './wallet-list';
import type { MadeBefore } from './wallets';

export { createInbox } from './inbox';

type Full = ReturnType<typeof createFull>;
const LOADING = { is: 'loading' } as const;
const UNAVAILABLE = { is: 'unknown', why: 'Your account couldn’t be loaded. Try again.' } as const;

export function createPerson(deps: {
  api: () => ApiClient;
  userId: Store<string | null>;
  own: MakeOwn;
  changed: () => void;
  /** What our service says about the wallet it made with them, and "look again". */
  said: Store<Answer<MadeBefore>>;
  readAgain(): void;
  settle(): Promise<void>;
  trading: Trading;
}): PersonHere & Pick<Required<PersonHere>, 'letters'> {
  const { api, userId, own } = deps;
  const status = standingReads(own, api);
  const letters = createLetterList(deps);
  const mine = <T>(work: (get: Get) => Answer<T>): Live<T> => live<T>((get) => get(userId) ?? '', work);
  const open = mine((get) =>
    all([get(status.freeze.now), get(status.broken.now)] as const, (freeze, broken) => {
      const closing = get(status.closing.now);
      return standing(freeze, broken, null, has(closing) ? closing.value : null);
    }),
  );
  const settings = createSettings();

  let full: Full | undefined;
  let pending: Promise<Full | null> | undefined;
  let state: Known<never> = LOADING;
  const waiting = new Set<() => void>();
  function loadFull(): Promise<Full | null> {
    return (pending ??= import('./full')
      .then(({ createFull }) => createFull(deps, { status, open, settings, letters }))
      .then(
        (account) => {
          full = account;
          for (const connect of waiting) connect();
          waiting.clear();
          return account;
        },
        () => {
          pending = undefined;
          state = UNAVAILABLE;
          // Keep current subscriptions so a retry from any other read or action also restores them.
          for (const connect of waiting) connect();
          return null;
        },
      ));
  }

  function lazyLive<T>(get: (account: Full) => Live<T>): Live<T> {
    return {
      read: () => (full ? get(full).read() : state),
      watch(change) {
        if (full) return get(full).watch(change);
        let off: (() => void) | undefined;
        const connect = () => {
          if (full) off = get(full).watch(change);
          change();
        };
        waiting.add(connect);
        void loadFull();
        return () => {
          waiting.delete(connect);
          off?.();
        };
      },
    };
  }

  async function act(run: (account: Full) => Promise<Said>): Promise<Said> {
    const user = userId.read();
    const account = full ?? (await loadFull());
    if (!account) return refused('unread', UNAVAILABLE.why);
    if (userId.read() !== user) return refused('changed', 'The account changed. Try again.');
    return run(account);
  }

  return {
    settings: settings.now,
    standing: open,
    picking: { read: picking.read, watch: picking.watch, set: pick },
    wallets: walletList({ ...deps, mine }),
    me: lazyLive((p) => p.me),
    security: lazyLive((p) => p.security),
    reach: lazyLive((p) => p.reach),
    devices: lazyLive((p) => p.devices),
    happened: lazyLive((p) => p.happened),
    keys: lazyLive((p) => p.keys),
    telling: lazyLive((p) => p.telling),
    traders: lazyLive((p) => p.traders),
    letters: {
      list: letters.list,
      lines: perKeyLately((id) => lazyLive((p) => p.letters.lines(id))),
      write: (about, words) => act((p) => p.letters.write(about, words)),
      answer: (id, words) => act((p) => p.letters.answer(id, words)),
      settle: (id) => act((p) => p.letters.settle(id)),
    },
    async closing() {
      const account = full ?? (await loadFull());
      return account ? account.closing() : { no: UNAVAILABLE.why };
    },
    // Forms and the command box watch account reads. Until then, never approve a change without its review.
    before: (order) =>
      order.do === 'set'
        ? { refused: null, takes: [] }
        : (full?.before(order) ?? {
            refused: state.is === 'unknown' ? state.why : 'Loading your account…',
            takes: [],
          }),
    can: (what) => what === 'set' || (full?.can(what) ?? false),
    do: async (order) => (order.do === 'set' ? settings.set(order.settings) : act((p) => p.do(order))),
    prove: (ask, proof) => act((p) => p.prove(ask, proof)),
    again: (ask) => act((p) => p.again(ask)),
    over: (ask) => full?.over(ask),
  };
}
