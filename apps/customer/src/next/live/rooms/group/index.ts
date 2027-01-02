/**
 * A leader's link inside the app. Nobody joins on terms they didn't read: what the wallet signs is held against the page once more, and
 * our service refuses another version. A press that got no answer is asked about, never repeated blindly.
 */
import type { LedGroup } from '@intafaced/contracts/trade-group-page';
import type { GroupInvite } from '@intafaced/contracts/trade-venue-groups';
import { add, cmp, mul } from '../../../base/dec';
import { forgetInvited, invitedTo, keepInvited } from '../../../base/invited';
import { whenConnected, type Acting } from '../../../../features/trade/plain';
import type { Dec, Known, Live, Refused } from '../../../plug';
import type { Group, GroupPart } from '../../../plug/rooms/group';
import { cell, type Cell } from '../../cell';
import { refusedAs } from '../../orders/words';
import { derive, type Store } from '../../store';
import type { RoomDeps } from '../index';
import { groupDoor, type GroupDoor } from './door';
import type { PagesDeps } from './page';

export interface GroupDeps {
  readonly door: GroupDoor;
  readonly userId: Store<string | null>;
  /** The wallet they trade with, once it is open. */
  readonly wallet: Store<string | null>;
  /** Opens it where it isn't. A wallet made with their account asks nothing. */
  open(): Promise<Refused | null>;
  /** Proves to our service that the wallet is theirs, where it wasn't shown yet: until then nobody reads its fee or its group. */
  connect: Acting['connect'];
  /** In basis points: our fee on a trade, the most of it that the wallet signs for any order, and whether it did. Null: nobody could say. */
  fee(): { readonly bps: Dec; readonly most: Dec; readonly agreed: boolean } | null;
  look(): Promise<void>;
  /** The one signature: the most a trade may pay beside the exchange. */
  agree(): Promise<Refused | null>;
  /** What a group's page asks. Its file comes with the first page somebody opens, because this one comes with every Home. */
  readonly pages: Pick<PagesDeps, 'door'>;
}

const SHARE = '0.0001';
const share = (bps: Dec): Dec => mul(bps, SHARE, 'half-up');
export const readAs = ({ code, name, ledBy, leader, version, cost }: GroupInvite): Group => ({
  code,
  name,
  ledBy,
  leader,
  version,
  cost: {
    exchange: share(cost.exchangeBps),
    leader: share(cost.leaderBps),
    ours: share(cost.appBps),
    alone: share(cost.aloneBps),
    most: share(cost.mostBps),
  },
});

export const CHANGED = 'What a trade costs changed after you opened this. Read it again, then join.';
const known = <T>(now: Known<T>): T | null => ('value' in now ? now.value : null);
const UNREAD: Refused = { refused: 'next.group_unread', words: 'The invitation can’t be read right now. You haven’t joined.', again: true };
const ELSEWHERE = (name: string): Refused => ({
  refused: 'next.group_other',
  words: `You trade in ${name} now. Leave that group to join this one.`,
});
const STILL_IN: Refused = { refused: 'next.group_stays', words: 'You are still in the group. Try again.', again: true };
const ANOTHER: Refused = { refused: 'next.another_person', words: 'Somebody else is signed in now. They haven’t joined.' };

export function createGroup(deps: GroupDeps): GroupPart {
  const { door } = deps;
  const invites = new Map<string, { said: GroupInvite | null; now: Cell<Group | null>; asking: Promise<void> | null }>();
  const at = (code: string) => {
    let one = invites.get(code);
    if (!one) invites.set(code, (one = { said: null, now: cell<Group | null>(), asking: null }));
    return one;
  };
  const read = (code: string): Promise<void> => {
    const one = at(code);
    return (one.asking ??= door
      .invite(code)
      .then((answer) => {
        if (answer.ok) {
          one.said = answer.data.invite;
          one.now.set({ is: 'known', value: one.said && readAs(one.said), at: Date.now() });
        } else if (!('value' in one.now.read())) one.now.set({ is: 'unknown', why: refusedAs(answer).words });
      })
      .finally(() => {
        one.asking = null;
      }));
  };

  const theirs = new Map<string, Cell<Group | null>>();
  const leads = new Map<string, Cell<readonly LedGroup[]>>();
  const ledOf = (user: string, owner: string): Cell<readonly LedGroup[]> => {
    const key = `${user} ${owner}`;
    let one = leads.get(key);
    if (!one) leads.set(key, (one = cell<readonly LedGroup[]>()));
    return one;
  };
  const mineOf = (user: string, owner: string): Cell<Group | null> => {
    const key = `${user} ${owner}`;
    let one = theirs.get(key);
    if (!one) {
      theirs.set(key, (one = cell<Group | null>()));
      const now = one;
      const led = ledOf(user, owner);
      void door.mine(owner).then((answer) => {
        if (now.read().is !== 'known') tells(now, answer);
        if (led.read().is !== 'known') tellsLed(led, answer);
      });
    }
    return one;
  };
  const tells = (now: Cell<Group | null>, answer: Awaited<ReturnType<GroupDoor['mine']>>): void =>
    now.set(
      answer.ok
        ? { is: 'known', value: answer.data.group && readAs(answer.data.group), at: Date.now() }
        : { is: 'unknown', why: refusedAs(answer).words },
    );
  const tellsLed = (led: Cell<readonly LedGroup[]>, answer: Awaited<ReturnType<GroupDoor['mine']>>): void =>
    led.set(answer.ok ? { is: 'known', value: answer.data.led ?? [], at: Date.now() } : { is: 'unknown', why: refusedAs(answer).words });
  /** The group they are in, asked now by somebody who pressed: so their wallet may ask them to prove that it is theirs. */
  const asksMine = async (user: string, owner: string): Promise<Refused | null> => {
    const now = mineOf(user, owner);
    const answer = await whenConnected({ connect: deps.connect, owner }, () => door.mine(owner));
    if ('kind' in answer)
      return { refused: 'next.wallet_failed', words: answer.detail ?? 'Your wallet didn’t answer. Try again.', again: true };
    if (answer.ok || now.read().is !== 'known') tells(now, answer);
    const led = ledOf(user, owner);
    if (answer.ok || led.read().is !== 'known') tellsLed(led, answer);
    return answer.ok ? null : refusedAs(answer);
  };
  const NONE: Known<Group | null> = { is: 'known', value: null, at: 0 };
  const mine: Live<Group | null> = derive((get) => {
    const user = get(deps.userId),
      owner = get(deps.wallet);
    if (user === null) return NONE;
    return owner === null ? { is: 'loading' } : get(mineOf(user, owner));
  });

  const NO_LED: Known<readonly LedGroup[]> = { is: 'known', value: [], at: 0 };
  const led: Live<readonly LedGroup[]> = derive((get) => {
    const user = get(deps.userId),
      owner = get(deps.wallet);
    if (user === null) return NO_LED;
    if (owner === null) return { is: 'loading' };
    // One question brings both.
    get(mineOf(user, owner));
    return get(ledOf(user, owner));
  });
  let pages: ReturnType<GroupPart['pages']> | null = null;

  async function joins(group: Group): Promise<Refused | null> {
    const user = deps.userId.read();
    if (user === null) return { refused: 'next.no_person', words: 'Sign in first. Nothing was signed.' };
    if (deps.wallet.read() === null) {
      const no = await deps.open();
      if (no) return no;
    }
    const owner = deps.wallet.read();
    if (owner === null) return { refused: 'next.no_wallet', words: 'Open your wallet first. Nothing was signed.' };
    const same = () => deps.userId.read() === user && deps.wallet.read() === owner;
    // What they read, and what it says now: both have to be the same before anything is signed.
    await read(group.code);
    if (!same()) return ANOTHER;
    const { said } = at(group.code);
    if (!said) return UNREAD;
    if (JSON.stringify(readAs(said)) !== JSON.stringify(group)) return { refused: 'next.group_changed', words: CHANGED };
    const unread = await asksMine(user, owner);
    if (!same()) return ANOTHER;
    if (unread) return unread;
    const other = known(mineOf(user, owner).read());
    if (other && other.code !== group.code) return ELSEWHERE(other.name);
    // A look that began before the wallet was shown says nothing yet, and a second one waits for it.
    for (let i = 0; i < 2 && !deps.fee(); i++) await deps.look();
    if (!same()) return ANOTHER;
    const fee = deps.fee();
    if (!fee) return UNREAD;
    // The wallet signs the number that stands on the page, and no other.
    const parts = add(said.cost.leaderBps, said.cost.appBps);
    if (cmp(said.cost.mostBps, fee.most) !== 0 || cmp(parts, fee.bps) > 0) return { refused: 'next.group_changed', words: CHANGED };
    if (!fee.agreed) {
      const no = await deps.agree();
      if (no) return no;
      if (!same()) return ANOTHER;
    }
    const into = mineOf(user, owner);
    const answer = await door.join(owner, said);
    if (answer.ok && answer.data.group) {
      into.set({ is: 'known', value: readAs(answer.data.group), at: Date.now() });
      return null;
    }
    // No answer isn't a no: whether they are in is asked before anybody presses again.
    const is = await door.mine(owner);
    if (is.ok && is.data.group?.code === said.code) {
      into.set({ is: 'known', value: readAs(is.data.group), at: Date.now() });
      return null;
    }
    return answer.ok ? UNREAD : refusedAs(answer);
  }

  async function leaves(group: Group): Promise<Refused | null> {
    const user = deps.userId.read(),
      owner = deps.wallet.read();
    if (user === null || owner === null) return { refused: 'next.no_wallet', words: 'Open your wallet first. You are still in the group.' };
    const now = mineOf(user, owner);
    let answer = await door.leave(owner, group.code);
    // No answer isn't a no here either.
    if (!answer.ok) {
      const is = await door.mine(owner);
      if (!is.ok || is.data.group?.code === group.code) return refusedAs(answer);
      answer = is;
    }
    const { group: after } = answer.data;
    now.set({ is: 'known', value: after && readAs(after), at: Date.now() });
    return after?.code === group.code ? STILL_IN : null;
  }

  // What was opened in this tab counts at once; what an earlier visit left is read from the browser.
  const opened = cell<number>({ is: 'known', value: 0, at: 0 });
  /** Whether they lead this group. Null: that is being asked. Where nobody can say, such as before a wallet is open, it isn't held against an invitation. */
  const leadsIt = (code: string, now: Known<readonly LedGroup[]>, owner: string | null): boolean | null =>
    now.is === 'loading' && owner !== null ? null : known(now)?.some((one) => one.code === code) === true;
  const waits: Live<string | null> = derive((get) => {
    get(opened);
    const code = invitedTo(get(deps.userId));
    if (code === null) return { is: 'known', value: null, at: 0 };
    const own = leadsIt(code, get(led), get(deps.wallet));
    if (own !== false) return own ? { is: 'known', value: null, at: 0 } : { is: 'loading' };
    const now = get(at(code).now),
      is = known(get(mine));
    if (now.is === 'loading') void read(code);
    if (!('value' in now)) return now;
    const one = now.value;
    return {
      ...now,
      value: !one || is?.code === code ? null : `${one.ledBy ?? 'A leader'} invites you to ${one.name}. Look, then join.`,
    };
  });
  const again = (): void => opened.set({ is: 'known', value: (known(opened.read()) ?? 0) + 1, at: 0 });
  /** Ends the wait of the last link that was opened. */
  let unasked: (() => void) | null = null;
  const done = (code: string): void => {
    const user = deps.userId.read();
    if (user !== null && invitedTo(user) === code) forgetInvited(user);
    again();
  };

  // One after the other, so that a late answer to the first never writes over the second.
  let joining: Promise<Refused | null> | null = null,
    leaving: Promise<Refused | null> | null = null;
  return {
    invite(code) {
      const one = at(code);
      if (one.now.read().is === 'loading') void read(code);
      return one.now;
    },
    again(code) {
      if (code === null) {
        const user = deps.userId.read(),
          owner = deps.wallet.read();
        if (user === null || owner === null) return;
        const now = mineOf(user, owner);
        if (now.read().is === 'known') return;
        now.set({ is: 'loading' });
        void asksMine(user, owner).then((no) => {
          if (no && now.read().is === 'loading') now.set({ is: 'unknown', why: no.words });
        });
        return;
      }
      const { now } = at(code);
      if (!('value' in now.read())) now.set({ is: 'loading' });
      void read(code);
    },
    opens(code) {
      const user = deps.userId.read();
      if (invitedTo(user) === code) return;
      // Nobody is invited to their own group. Until that is known nothing is kept, so that no other leader's invitation is lost to it.
      const settles = (): boolean => {
        if (deps.userId.read() !== user) return true;
        const own = leadsIt(code, led.read(), deps.wallet.read());
        if (own === false) {
          keepInvited(user, code);
          again();
        }
        return own !== null;
      };
      unasked?.();
      unasked = null;
      if (settles()) return;
      const stop = led.watch(() => {
        if (!settles()) return;
        stop();
        if (unasked === stop) unasked = null;
      });
      unasked = stop;
    },
    invited: derive((get) => {
      get(opened);
      const code = invitedTo(get(deps.userId));
      return { is: 'known', value: code !== null && leadsIt(code, get(led), get(deps.wallet)) ? null : code, at: 0 };
    }),
    mine,
    led,
    pages: () =>
      (pages ??= import('./page').then(
        (m) =>
          m.createPages({
            ...deps.pages,
            userId: deps.userId,
            wallet: deps.wallet,
            open: deps.open,
            connect: deps.connect,
            started: (user, owner, now) => ledOf(user, owner).set({ is: 'known', value: now, at: Date.now() }),
          }),
        (error: unknown) => {
          // A file that didn't come is asked for again with the next press.
          pages = null;
          throw error;
        },
      )),
    waits,
    join: (group) =>
      (joining ??= Promise.resolve(leaving)
        .then(() => joins(group))
        .then((no) => {
          if (!no) done(group.code);
          return no;
        })
        .finally(() => {
          joining = null;
        })),
    leave: (group) =>
      (leaving ??= Promise.resolve(joining)
        .then(() => leaves(group))
        .finally(() => {
          leaving = null;
        })),
  };
}

const made = new WeakMap<RoomDeps, GroupPart>();
/** One for the list, for Home and for the room itself: what one of them learns the others know. */
export function groupOf(deps: RoomDeps): GroupPart {
  let one = made.get(deps);
  if (!one)
    made.set(
      deps,
      (one = createGroup({
        door: groupDoor(deps.api),
        userId: deps.userId,
        wallet: deps.address,
        open: deps.opens,
        connect: (owner) => deps.acting().connect(owner),
        fee: deps.fee.now,
        look: deps.fee.look,
        agree: deps.fee.agree,
        pages: { door: () => import('./page-door').then((m) => m.pageDoor(deps.api)) },
      })),
    );
  return one;
}
