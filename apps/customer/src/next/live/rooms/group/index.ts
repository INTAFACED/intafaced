/**
 * `plug.group`: a leader's link inside the app. Nobody joins on terms they didn't read: what the wallet signs is held against the page once more, and
 * our service refuses another version. A press that got no answer is asked about, never repeated blindly.
 */
import type { GroupInvite } from '@intafaced/contracts/trade-venue-groups';
import { add, cmp, mul } from '../../base/dec';
import type { Dec, Known, Live, Refused } from '../../plug';
import type { Group, GroupPart } from '../../plug/group';
import { cell, type Cell } from '../cell';
import { refusedAs } from '../orders/words';
import { derive, type Store } from '../store';
import type { GroupDoor } from './door';

export interface GroupDeps {
  readonly door: GroupDoor;
  readonly userId: Store<string | null>;
  /** The wallet they trade with, once it is open. */
  readonly wallet: Store<string | null>;
  /** Opens it where it isn't. A wallet made with their account asks nothing. */
  open(): Promise<Refused | null>;
  /** The fee our orders carry now, in basis points, and whether this wallet agreed to it. Null: nobody could say. */
  fee(): { readonly bps: Dec; readonly agreed: boolean } | null;
  look(): Promise<void>;
  /** The one signature: the most a trade may pay beside the exchange. */
  agree(): Promise<Refused | null>;
}

const SHARE = '0.0001';
const share = (bps: Dec): Dec => mul(bps, SHARE, 'half-up');
export const groupOf = ({ code, name, ledBy, version, cost }: GroupInvite): Group => ({
  code,
  name,
  ledBy,
  version,
  cost: { exchange: share(cost.exchangeBps), leader: share(cost.leaderBps), ours: share(cost.appBps), most: share(cost.mostBps) },
});

export const CHANGED = 'What a trade costs changed after you opened this. Read it again, then join.';
const UNREAD: Refused = { refused: 'next.group_unread', words: 'The invitation can’t be read right now. Nothing was signed.', again: true };
const STILL_IN: Refused = { refused: 'next.group_stays', words: 'You are still in the group. Try again.', again: true };
const ANOTHER: Refused = { refused: 'next.another_person', words: 'Somebody else is signed in now. Nothing was signed.' };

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
          one.now.set({ is: 'known', value: one.said && groupOf(one.said), at: Date.now() });
        } else if (!('value' in one.now.read())) one.now.set({ is: 'unknown', why: refusedAs(answer).words });
      })
      .finally(() => {
        one.asking = null;
      }));
  };

  const theirs = new Map<string, Cell<Group | null>>();
  const mineOf = (user: string, owner: string): Cell<Group | null> => {
    const key = `${user} ${owner}`;
    let one = theirs.get(key);
    if (!one) {
      theirs.set(key, (one = cell<Group | null>()));
      const now = one;
      void door.mine(owner).then((answer) => {
        if (now.read().is === 'known') return;
        now.set(
          answer.ok
            ? { is: 'known', value: answer.data.group && groupOf(answer.data.group), at: Date.now() }
            : { is: 'unknown', why: refusedAs(answer).words },
        );
      });
    }
    return one;
  };
  const NONE: Known<Group | null> = { is: 'known', value: null, at: 0 };
  const mine: Live<Group | null> = derive((get) => {
    const user = get(deps.userId),
      owner = get(deps.wallet);
    if (user === null) return NONE;
    return owner === null ? { is: 'loading' } : get(mineOf(user, owner));
  });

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
    if (JSON.stringify(groupOf(said)) !== JSON.stringify(group)) return { refused: 'next.group_changed', words: CHANGED };
    if (!deps.fee()) await deps.look();
    if (!same()) return ANOTHER;
    const fee = deps.fee();
    if (!fee) return UNREAD;
    // The wallet signs the number that stands on the page, and no other.
    const parts = add(said.cost.leaderBps, said.cost.appBps);
    if (cmp(said.cost.mostBps, fee.bps) !== 0 || cmp(parts, fee.bps) > 0) return { refused: 'next.group_changed', words: CHANGED };
    if (!fee.agreed) {
      const no = await deps.agree();
      if (no) return no;
      if (!same()) return ANOTHER;
    }
    const into = mineOf(user, owner);
    const answer = await door.join(owner, said);
    if (answer.ok && answer.data.group) {
      into.set({ is: 'known', value: groupOf(answer.data.group), at: Date.now() });
      return null;
    }
    // No answer isn't a no: whether they are in is asked before anybody presses again.
    const is = await door.mine(owner);
    if (is.ok && is.data.group?.code === said.code) {
      into.set({ is: 'known', value: groupOf(is.data.group), at: Date.now() });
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
    now.set({ is: 'known', value: after && groupOf(after), at: Date.now() });
    return after?.code === group.code ? STILL_IN : null;
  }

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
      const { now } = at(code);
      if (!('value' in now.read())) now.set({ is: 'loading' });
      void read(code);
    },
    mine,
    join: (group) =>
      (joining ??= Promise.resolve(leaving)
        .then(() => joins(group))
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
