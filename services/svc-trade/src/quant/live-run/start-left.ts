import type { Principal } from '@intafaced/auth';
import { compare, formatAmount, ZERO, type Amount } from '@intafaced/ledger-client/money';
import type { UserVenueAccount } from '@intafaced/venue-contracts';
import type { UserVenueDoor } from '../../venue/user-venue-door.js';
import { liveApproveKey, liveFundKey, type LiveRunRecord } from './store.js';

/**
 * What is left of a start that ended before it traded. Its person can have signed for its money or its permission right before that, on another device
 * too, and whatever left then still arrives.
 */
export interface StartLeft {
  /** Signed for, and the exchange hasn't said what became of it. */
  readonly arrives: 'money' | 'permission' | null;
  /** What lies in its account since. Null: could not be read. */
  readonly money: Amount | null;
  /** The exchange lists its permission. Our own key for it signs nothing any more. Null: could not be read. */
  readonly permission: boolean | null;
}

type Came = 'nothing' | 'open' | 'here';

/** What somebody signs to take the permission of a start back. */
export const PERMISSION_BACK = 'run-permission-back:';
/** One machine of the exchange can lag behind the others. So long after it took a permission, or the end of one, a list without it may be an older one. */
const MAY_BE_OLDER_MS = 60_000;

/** It is over and never traded. */
export const neverBegan = (r: Pick<LiveRunRecord, 'state' | 'startedAt'>): boolean =>
  (r.state === 'ended' || r.state === 'abandoned') && r.startedAt === null;

/** What lies there, or whether the exchange lists its permission, couldn't be read. */
export const isLeftUnread = ({ money, permission }: StartLeft): boolean => money === null || permission === null;

const isThere = (left: StartLeft): boolean => left.arrives !== null || left.money !== ZERO || left.permission !== false;

/**
 * Of all runs of one person those that ended before they traded and left something. A move or a permission that has no answer is asked about here, so
 * it settles for whoever looks. The money that such starts brought to an account is told once, by the newest of them, as its own page shows it. A later
 * run that traded there, or still waits for a signature, has the account for itself: then nothing of it is told here.
 */
export async function startsLeft(
  { door, principal }: { readonly door: UserVenueDoor; readonly principal: Principal },
  runs: readonly LiveRunRecord[],
  unread: (runId: string, error: unknown) => void,
): Promise<ReadonlyMap<string, StartLeft>> {
  // What an idea brought its person brings home by its name. So a run of saved orders tells of it only where no idea can.
  const isOfOrders = (r: LiveRunRecord) => Number(r.plan.length > 0);
  const newestFirst = runs.toSorted((x, y) => isOfOrders(x) - isOfOrders(y) || +y.createdAt - +x.createdAt);
  // Whoever can't be asked said nothing, so it may still arrive. That one keeps nobody from hearing about all the others.
  const whether = (r: LiveRunRecord, key: string): Promise<Came> =>
    cameOf(door, principal, key).catch((error: unknown) => {
      unread(r.runId, error);
      return 'open';
    });
  const came = await Promise.all(
    newestFirst.filter(neverBegan).map(async (r) => {
      const [money, permission] = await Promise.all([
        whether(r, liveFundKey(r.strategyId, r.runId)),
        whether(r, liveApproveKey(r.strategyId, r.runId)),
      ]);
      return { r, money, permission };
    }),
  );
  const accountOf = (r: LiveRunRecord) => `${r.venueId}:${r.subAccount}`;
  const its = came.map((one) => {
    const isLater = (other: LiveRunRecord) =>
      !neverBegan(other) && accountOf(other) === accountOf(one.r) && other.createdAt > one.r.createdAt;
    return { ...one, isIts: !runs.some(isLater) };
  });
  const brought = new Set(its.filter(({ isIts, money }) => isIts && money === 'here').map(({ r }) => accountOf(r)));
  // Each account is taken out by the first that tells of it, and that is the newest.
  const left = its.map((one) => ({ ...one, speaks: one.isIts && brought.delete(accountOf(one.r)) }));
  const read = async <T>(r: LiveRunRecord, does: () => Promise<T>): Promise<T | null> =>
    does().catch((error: unknown) => {
      unread(r.runId, error);
      return null;
    });
  const all = await Promise.all(
    left.map(async ({ r, money, permission, speaks, isIts }) => {
      const account = { venueId: r.venueId, owner: r.owner, subAccount: r.subAccount };
      const found: StartLeft = {
        arrives: permission === 'open' ? 'permission' : money === 'open' ? 'money' : null,
        money: speaks ? await read(r, () => worthOf(door, account)) : ZERO,
        permission: isIts && permission === 'here' ? await read(r, () => isListed(door, principal, r, account)) : false,
      };
      return [r.runId, found] as const;
    }),
  );
  return new Map(all.filter(([, one]) => isThere(one)));
}

/** Null: the list says something else than what the exchange itself took a moment ago, so it can be older than that. The next look knows. */
async function isListed(door: UserVenueDoor, by: Principal, r: LiveRunRecord, account: UserVenueAccount): Promise<boolean | null> {
  const { value, asOf } = await (await door.venue()).agents(account, true);
  const is = value.some((one) => one.address.toLowerCase() === r.agentAddress);
  const [given, ends] = await Promise.all([
    door.stored(by, liveApproveKey(r.strategyId, r.runId)),
    door.storedByPrefix(by, `${PERMISSION_BACK}${r.runId}:`),
  ]);
  const took = [...(given ? [given] : []), ...ends].flatMap(({ lastOutcome: one, prepared: { intent } }) =>
    one?.definite && one.accepted ? [{ at: one.asOf.getTime(), stands: intent.kind === 'approve_agent' }] : [],
  );
  const last = took.toSorted((x, y) => x.at - y.at).at(-1);
  return last && last.stands !== is && asOf.getTime() - last.at < MAY_BE_OLDER_MS ? null : is;
}

const worthOf = async (door: UserVenueDoor, account: UserVenueAccount): Promise<Amount> => {
  const venue = await door.venue();
  if (!venue.accountSummary) throw new Error('the exchange does not say what lies there');
  const { equity } = (await venue.accountSummary(account)).value;
  return compare(equity, ZERO) > 0 ? equity : ZERO;
};

async function cameOf(door: UserVenueDoor, by: Principal, key: string): Promise<Came> {
  if (!(await door.stored(by, key))?.signature) return 'nothing';
  const answer = await door.answerOfMove(by, key);
  return answer === 'open' ? 'open' : answer === 'made' ? 'here' : 'nothing';
}

export const startLeftOut = (left: StartLeft) => ({
  arrives: left.arrives,
  money: left.money === null ? null : formatAmount(left.money),
  permission: left.permission,
});
