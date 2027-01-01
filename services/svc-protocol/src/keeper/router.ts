import {
  PROTOCOL_PROTECTED_ACCOUNT_FILL,
  PROTOCOL_PROTECTED_ACCOUNT_FOLLOW,
  PROTOCOL_PROTECTED_ACCOUNT_FOLLOWED,
  PROTOCOL_PROTECTED_ACCOUNT_STAYS,
  PROTOCOL_PROTECTED_ACCOUNT_UNFOLLOW,
  PROTOCOL_PROTECTED_ACCOUNT_WHERE,
  type ProtectedAccountPlace,
} from '@intafaced/contracts/protocol-protected-account-procedures';
import {
  PROTOCOL_PROTECTED_ACCOUNT_ASKING,
  PROTOCOL_PROTECTED_ACCOUNT_CHECK,
  PROTOCOL_PROTECTED_ACCOUNT_HELD,
  PROTOCOL_PROTECTED_ACCOUNT_LANDED,
  PROTOCOL_PROTECTED_ACCOUNT_LOOK,
  PROTOCOL_PROTECTED_ACCOUNT_PAID,
  PROTOCOL_PROTECTED_ACCOUNT_SEND,
  PROTOCOL_PROTECTED_ACCOUNT_VOUCH,
  PROTOCOL_PROTECTED_ACCOUNT_VOUCHED,
} from '@intafaced/contracts/protocol-protected-account-use-procedures';
import { router } from '@intafaced/contracts/trpc';
import { getAddress } from 'viem';
import { mountProtocolRecord } from '../record-mount.js';
import type { ownAccount } from './own-account.js';
import { protectedAccountUse } from './use.js';
import { FILLS, type practiceDollars } from './practice.js';
import { ProtectedAccountWarnings, refusal, watchedChain, type FollowStore } from './warnings.js';

export interface ProtectedAccounts {
  readonly places: () => Promise<ProtectedAccountPlace[]>;
  readonly warnings: ProtectedAccountWarnings;
  readonly use: ReturnType<typeof protectedAccountUse>;
  /** The one that decides it right before a wallet signs (`what-leaves.ts`). */
  readonly stays: ReturnType<typeof ownAccount>;
  /** They are using it. Only on a practice network is anything done about that. It never fails. */
  readonly used?: (userId: string) => Promise<void>;
  /** Absent: this service gives nobody dollars. */
  readonly fill?: ReturnType<typeof practiceDollars>;
}

/** So long at most a call waits for the coins that pay its fee: a stop goes on without them. */
const FEE_WAITS_MS = 1_500;

export function createProtectedAccountRouter({ places, warnings, use, stays, used, fill }: ProtectedAccounts) {
  /** What is asked next can depend on the coins, so it waits for them, and never for long. */
  const withFee = async (userId: string): Promise<void> => {
    if (!used) return;
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<void>((done) => (timer = setTimeout(done, FEE_WAITS_MS)));
    await Promise.race([used(userId).catch(() => undefined), late]);
    clearTimeout(timer);
  };
  return router({
    where: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_WHERE, async () => ({
      places: (await places()).map((one) => (fill && one.state === 'ready' && one.dollars.length > 0 ? { ...one, fills: FILLS } : one)),
    })),
    fill: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_FILL, async ({ ctx, input }) => {
      if (!fill) throw refusal('PRECONDITION_FAILED', 'protocol.protected_account_no_fill', 'nobody gives dollars there.');
      await withFee(ctx.principal.userId);
      return fill(ctx.principal.userId, input);
    }),
    // Read for everybody who opens the app. Coins given here would make somebody new look like one who has money already.
    followed: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_FOLLOWED, ({ ctx }) => warnings.followed(ctx.principal.userId)),
    follow: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_FOLLOW, async ({ ctx, input }) => {
      const { chainId, account, shown = null } = input;
      await warnings.follow(ctx.principal.userId, { chainId, account: getAddress(account), shown });
      return warnings.followed(ctx.principal.userId);
    }),
    unfollow: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_UNFOLLOW, async ({ ctx, input }) => {
      await warnings.unfollow(ctx.principal.userId, input.chainId, getAddress(input.account));
      return warnings.followed(ctx.principal.userId);
    }),
    stays: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_STAYS, async ({ ctx, input: { chainId, account } }) => ({
      stays: await stays(ctx.principal.userId, { chainId, to: account }),
    })),
    look: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_LOOK, ({ ctx, input }) => {
      void withFee(ctx.principal.userId);
      return use.look(input);
    }),
    held: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_HELD, ({ input }) => use.held(input)),
    check: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_CHECK, async ({ ctx, input }) => {
      await withFee(ctx.principal.userId);
      return use.check(ctx.principal.userId, input);
    }),
    send: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_SEND, ({ ctx, input }) => use.send(ctx.principal.userId, input)),
    paid: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_PAID, ({ input }) => use.paid(input)),
    landed: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_LANDED, ({ input }) => use.landed(input)),
    vouched: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_VOUCHED, ({ input }) => use.vouched(input)),
    asking: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_ASKING, ({ ctx, input }) => use.asking(ctx.principal.userId, input)),
    vouch: mountProtocolRecord(PROTOCOL_PROTECTED_ACCOUNT_VOUCH, ({ input }) => use.vouch(input)),
  });
}

const nobody: FollowStore = {
  add: async () => false,
  remove: async () => undefined,
  of: async () => [],
  since: async () => null,
  on: async () => [],
  told: async () => undefined,
  saidSilence: async () => undefined,
};
/** Switched off: no place, nobody followed, nothing said, nothing handed on. */
export const NO_PROTECTED_ACCOUNTS: ProtectedAccounts = {
  places: async () => [],
  stays: async () => false,
  warnings: new ProtectedAccountWarnings({
    places: async () => [],
    store: nobody,
    open: () => watchedChain('http://127.0.0.1:1'),
    walletsOf: async () => [],
    publish: async () => undefined,
    onError: () => undefined,
    own: null,
  }),
  use: protectedAccountUse({
    places: async () => [],
    open: () => {
      throw new Error('protected accounts are switched off');
    },
    since: async () => null,
    vouches: { add: async () => false, of: async () => [], asking: async () => [] },
    whileFrozen: {
      heldFor: async () => 'unanswered',
      heldForTaker: async () => 'unanswered',
      isHeld: async () => true,
      protects: async () => false,
      getsThrough: async () => false,
    },
    paysNobody: async () => true,
    whichWallet: { against: async () => 'unread' },
    sends: { note: async () => 'twin', from: async () => [], forget: async () => undefined, tooLow: async () => undefined },
  }),
};
