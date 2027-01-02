/**
 * What stands on a group's page. Each answer belongs to the person and the wallet that asked, so whoever signs in next starts with nothing. Who may see it
 * our service decides with every question: somebody who left reads "no such page" with the next look.
 */
import type { LedGroup } from '@intafaced/contracts/trade-group-page';
import { whenConnected, type Acting } from '../../../../features/trade/plain';
import type { Refused } from '../../../plug';
import type { GroupPage, GroupPages, HowTheyTrade } from '../../../plug/rooms/group';
import { cell, type Cell } from '../../cell';
import { refusedAs } from '../../orders/words';
import { derive, type Store } from '../../store';
import type { PageDoor } from './page-door';

export interface PagesDeps {
  door(): Promise<PageDoor>;
  readonly userId: Store<string | null>;
  readonly wallet: Store<string | null>;
  /** Opens their wallet where it isn't. */
  open(): Promise<Refused | null>;
  connect: Acting['connect'];
  /** A group was started: these are all they lead now. */
  started(user: string, owner: string, led: readonly LedGroup[]): void;
}
interface Of {
  readonly page: Cell<GroupPage | null>;
  readonly results: Cell<HowTheyTrade>;
  asking: Promise<void> | null;
  /** How often this page was changed here. An answer that was asked for before that is older than what stands. */
  turn: number;
}
const NO_WALLET: Refused = { refused: 'next.no_wallet', words: 'Open your wallet first. Nothing was changed.' };
const ANOTHER: Refused = { refused: 'next.another_person', words: 'Somebody else is signed in now. Nothing was changed.' };

export function createPages(deps: PagesDeps): GroupPages {
  const all = new Map<string, Of>();
  const of = (user: string, owner: string, code: string): Of => {
    const key = `${user} ${owner} ${code}`;
    let one = all.get(key);
    if (!one) {
      all.set(key, (one = { page: cell(), results: cell(), asking: null, turn: 0 }));
      void ask(owner, code, one);
    }
    return one;
  };
  const ask = (owner: string, code: string, one: Of): Promise<void> =>
    (one.asking ??= (async () => {
      const { turn } = one,
        door = await deps.door(),
        [page, results] = await Promise.all([door.page(owner, code), door.results(owner, code)]),
        at = Date.now();
      if (one.turn !== turn) return;
      if (page.ok) one.page.set({ is: 'known', value: page.data.page, at });
      else stale(one.page, refusedAs(page).words);
      // A page that isn't theirs any more takes the results along.
      if (results.ok) one.results.set({ is: 'known', value: results.data, at });
      else stale(one.results, refusedAs(results).words);
    })()
      .catch((error: unknown) => {
        reportError(error);
        for (const now of [one.page, one.results]) stale(now as Cell<unknown>, 'This page can’t be read right now.');
      })
      .finally(() => {
        one.asking = null;
      }));
  const stale = <T>(now: Cell<T>, why: string): void => {
    const is = now.read();
    now.set('value' in is ? { is: 'old', value: is.value, at: is.at } : { is: 'unknown', why });
  };
  const live = <T>(pick: (one: Of) => Cell<T>, code: string) =>
    derive((get) => {
      const user = get(deps.userId),
        owner = get(deps.wallet);
      return user === null || owner === null ? ({ is: 'loading' } as const) : get(pick(of(user, owner, code)));
    });
  const pages = new Map<string, ReturnType<GroupPages['page']>>(),
    results = new Map<string, ReturnType<GroupPages['results']>>();
  const kept = <T>(from: Map<string, T>, code: string, make: () => T): T => {
    const one = from.get(code) ?? make();
    from.set(code, one);
    return one;
  };

  return {
    page: (code) => kept(pages, code, () => live((one) => one.page, code)),
    results: (code) => kept(results, code, () => live((one) => one.results, code)),
    look(code) {
      const user = deps.userId.read(),
        owner = deps.wallet.read();
      if (user !== null && owner !== null) void ask(owner, code, of(user, owner, code));
    },
    again(code) {
      const user = deps.userId.read(),
        owner = deps.wallet.read();
      if (user === null || owner === null) return void deps.open();
      const one = of(user, owner, code);
      void deps
        .door()
        .then((door) => whenConnected({ connect: deps.connect, owner }, () => door.page(owner, code)))
        .then(() => one.asking)
        .then(() => ask(owner, code, one))
        .catch(reportError);
    },
    async change(page, change) {
      const user = deps.userId.read(),
        owner = deps.wallet.read();
      if (user === null || owner === null) return NO_WALLET;
      const one = of(user, owner, page.code);
      one.turn += 1;
      const door = await deps.door(),
        answer = await whenConnected({ connect: deps.connect, owner }, () => door.change(owner, page.code, page.version, change));
      one.turn += 1;
      if ('kind' in answer)
        return { refused: 'next.wallet_failed', words: answer.detail ?? 'Your wallet didn’t answer. Try again.', again: true };
      if (answer.ok) {
        one.page.set({ is: 'known', value: answer.data.page, at: Date.now() });
        if (change.results !== undefined) void (one.asking ?? Promise.resolve()).then(() => ask(owner, page.code, one));
        return null;
      }
      // Changed elsewhere, or the answer got lost: what stands there now is read before anybody presses again.
      await one.asking;
      await ask(owner, page.code, one);
      return refusedAs(answer);
    },
    async start(name, ledBy) {
      const user = deps.userId.read();
      if (user === null) return NO_WALLET;
      if (deps.wallet.read() === null) {
        const no = await deps.open();
        if (no) return no;
      }
      const owner = deps.wallet.read();
      if (owner === null) return NO_WALLET;
      if (deps.userId.read() !== user) return ANOTHER;
      const door = await deps.door(),
        answer = await whenConnected({ connect: deps.connect, owner }, () => door.start(owner, name, ledBy));
      if ('kind' in answer)
        return { refused: 'next.wallet_failed', words: answer.detail ?? 'Your wallet didn’t answer. Try again.', again: true };
      if (!answer.ok) return refusedAs(answer);
      deps.started(user, owner, answer.data.led);
      const [made] = answer.data.led;
      return made ?? { refused: 'next.group_unread', words: 'Your group can’t be read right now. Look again before you start another.' };
    },
  };
}
