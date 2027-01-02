import { logLine } from '@intafaced/feature-kit';
import type { z } from 'zod';
import { router, TRPCError } from '@intafaced/contracts/trpc';
import { mountRecord, type RefusalOf } from '@intafaced/contracts/procedure-mount';
import {
  PRACTICE_RUNS_ADD,
  PRACTICE_RUNS_BACK,
  PRACTICE_RUNS_GET,
  PRACTICE_RUNS_START,
  type practiceRunsViewSchema,
} from '@intafaced/contracts/trade-practice-runs-procedures';
import { formatAmount, parseAmount } from '@intafaced/ledger-client/money';
import {
  VenueRefusalError,
  type AccountsTogether,
  type AsOf,
  type PracticeRun,
  type UserVenueAccount,
  type UserVenuePracticeRuns,
} from '@intafaced/venue-contracts';
import type { AccountCopyDoor, CopiesSeen } from './account-copy.js';
import { UserVenueDoorError, type ConnectedUserVenue } from './user-venue-door.js';
import { isNotOfferedError } from './venue-capabilities.js';
import { venueChecks } from './venue-trade-clear.js';

/** Whose account at which exchange. `owner` in small letters. */
export interface RunOwner {
  readonly userId: string;
  readonly venueId: string;
  readonly owner: string;
}
export interface PracticeRunsDeps {
  /**
   * How much of this person's still trades by itself here: a stop that we watch, an order in parts, a recurring buy, an agent. It knows the wallet and
   * not the account behind it, so it would go on with the dollars of the next one.
   */
  readonly working: (whose: RunOwner) => Promise<number>;
  /** How many strategies of theirs still trade or close something. That is said before an open position is: they hold it, not the desk. */
  readonly strategies?: ((whose: RunOwner) => Promise<number>) | undefined;
  /** What was told about an account, and stays with it. Said before another one takes its place, and again once one stands there. */
  readonly told: {
    /** `to`: the one that is asked back. Null: a fresh one. */
    readonly leaves: (whose: RunOwner, turn: { readonly from: string; readonly to: string | null }) => Promise<void>;
    readonly stands: (whose: RunOwner, now: { readonly account: string; readonly isFresh: boolean }) => Promise<void>;
  };
}

class PracticeRunsError extends Error {
  constructor(
    message: string,
    readonly code: 'trade.practice_runs_unavailable' | 'trade.practice_runs_request_invalid',
  ) {
    super(message);
    this.name = 'PracticeRunsError';
  }
}

const refusalOf: RefusalOf = (err) => {
  const e =
    err instanceof PracticeRunsError
      ? err
      : err instanceof VenueRefusalError
        ? new PracticeRunsError(err.refusal.detail, 'trade.practice_runs_unavailable')
        : err instanceof UserVenueDoorError && err.status < 500
          ? new PracticeRunsError(err.message, 'trade.practice_runs_request_invalid')
          : undefined;
  if (!e) return undefined;
  const code = e.code === 'trade.practice_runs_unavailable' ? 'SERVICE_UNAVAILABLE' : 'BAD_REQUEST';
  return { code: e.code, error: new TRPCError({ code, message: e.message, cause: e }) };
};

type View = z.input<typeof practiceRunsViewSchema>;
const togetherOf = ({ worth, made, open }: AccountsTogether) => ({
  worth: worth === null ? null : formatAmount(worth),
  made: made === null ? null : formatAmount(made),
  open,
});
const runOf = ({ run, startedAt, start, added, worth, made, coins, open, strategies }: PracticeRun): View['now'] => ({
  run,
  startedAt: startedAt.toISOString(),
  start: start === null ? null : formatAmount(start),
  added: formatAmount(added),
  worth: worth === null ? null : formatAmount(worth),
  made: made === null ? null : formatAmount(made),
  coins: coins.map(({ coin, size }) => ({ coin, size: formatAmount(size) })),
  open,
  strategies: strategies && { accounts: strategies.accounts, ...togetherOf(strategies), whole: togetherOf(strategies.whole) },
});
const viewOf = ({ stands, turn, now, kept, least, most, add, holds, refused }: UserVenuePracticeRuns): View => ({
  stands,
  turn,
  now: runOf(now),
  kept: kept.map(({ keptAt, ...one }) => ({ ...runOf(one), keptAt: keptAt.toISOString() })),
  least: formatAmount(least),
  most: formatAmount(most),
  add: { nth: add.nth, least: formatAmount(add.least), most: formatAmount(add.most) },
  holds,
  refused,
});

const unavailable = (): never => {
  throw new PracticeRunsError('there is no play-money account here', 'trade.practice_runs_unavailable');
};
const warn = (msg: string, err: unknown) =>
  process.stderr.write(logLine({ level: 'warn', msg: `trade.practice_runs.${msg}`, message: String(err) }));

const withHolds = (view: View, working: boolean): View => (view.holds === null && working ? { ...view, holds: 'still_working' } : view);

/** How often a change by another tab is followed before it is left to that one. */
const LOOKS_AGAIN = 5;

type Change = (venue: ConnectedUserVenue, account: UserVenueAccount) => Promise<AsOf<UserVenuePracticeRuns>> | undefined;

/**
 * A fresh play-money account, and the way back to an earlier one. The practice exchange does it and counts every dollar. This service adds what only
 * it knows: whether something still trades here by itself. Whose account it is, the guard on every `owner` has already asked.
 */
export function practiceRunsRouter(
  door: AccountCopyDoor | null | undefined,
  deps: PracticeRunsDeps | null | undefined,
  copies: CopiesSeen,
) {
  const guards = { refusalOf, checks: venueChecks };
  const at = async (userId: string, owner: string) => {
    if (!door || !deps) return unavailable();
    const venue = await door.venue();
    if (!venue.venue.practice || !venue.practiceRuns) return unavailable();
    const account = await door.account(owner);
    const whose: RunOwner = { userId, venueId: account.venueId, owner: account.owner.toLowerCase() };
    const [{ value }, working, strategies] = await Promise.all([
      venue.practiceRuns(account),
      deps.working(whose),
      deps.strategies?.(whose) ?? 0,
    ]);
    const view = viewOf(value);
    return {
      venue,
      account,
      whose,
      deps,
      value: strategies > 0 ? { ...view, holds: 'still_working' as const } : withHolds(view, working > 0),
    };
  };
  const turn = async (
    userId: string,
    { owner, turn: over, run: to = null }: { owner: string; turn: string; run?: string | null },
    change: Change,
  ): Promise<View> => {
    const {
      venue,
      account,
      whose,
      deps: { told },
      value,
    } = await at(userId, owner);
    // That turn is over: the press before this one, or another tab, did it already.
    if (value.turn !== over) return value;
    if (value.holds === 'still_working') return { ...value, refused: 'still_working' };
    const looks = () =>
      copies.look(userId, account, venue).catch((err: unknown) => {
        // Where nothing can be copied there is no copy to leave.
        if (!isNotOfferedError(err)) warn('copy_unseen', err);
      });
    if (!copies.has(account)) await looks();
    await told.leaves(whose, { from: value.stands, to });
    const after = viewOf(((await change(venue, account)) ?? unavailable()).value);
    const isTurned = after.turn !== over;
    // Another tab may change it once more before this note is written. So it is looked at again, until the last note is about what stands there.
    const note = async () => {
      let noted = after;
      await told.stands(whose, { account: noted.stands, isFresh: isTurned && to === null });
      for (let look = 0; look < LOOKS_AGAIN && venue.practiceRuns; look += 1) {
        const { value: seen } = await venue.practiceRuns(account);
        if (seen.turn === noted.turn) return;
        noted = viewOf(seen);
        await told.stands(whose, { account: noted.stands, isFresh: false });
      }
    };
    await Promise.all([note().catch((err: unknown) => warn('turn_untold', err)), isTurned ? looks() : null]);
    return after;
  };
  return router({
    get: mountRecord(PRACTICE_RUNS_GET, async ({ input, ctx }) => (await at(ctx.principal.userId, input.owner)).value, guards),
    start: mountRecord(
      PRACTICE_RUNS_START,
      ({ input, ctx }) =>
        turn(ctx.principal.userId, input, (venue, account) =>
          venue.startRun?.(account, { turn: input.turn, start: parseAmount(input.start) }),
        ),
      guards,
    ),
    add: mountRecord(
      PRACTICE_RUNS_ADD,
      async ({ input: { owner, turn: over, nth, dollars }, ctx }) => {
        const { venue, account, value } = await at(ctx.principal.userId, owner);
        if (value.turn !== over || value.add.nth !== nth) return value;
        const after = await venue.addToRun?.(account, { turn: over, nth, amount: parseAmount(dollars) });
        return withHolds(viewOf((after ?? unavailable()).value), value.holds === 'still_working');
      },
      guards,
    ),
    back: mountRecord(
      PRACTICE_RUNS_BACK,
      ({ input, ctx }) =>
        turn(ctx.principal.userId, input, (venue, account) => venue.bringRunBack?.(account, { turn: input.turn, run: input.run })),
      guards,
    ),
  });
}
