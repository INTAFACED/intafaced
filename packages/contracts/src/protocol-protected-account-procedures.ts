import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const seconds = z.number().int().positive();

/** How long the contract makes each thing wait, read from the contract itself. */
export const protectedAccountWaitsSchema = z.object({
  /** Raising a limit, paying above it, changing guardians or the heir. */
  slow: seconds,
  /** The same once one guardian agrees to it, counted from the asking. Absent: an older contract, where nobody makes it shorter. */
  agreed: seconds.optional(),
  /** Between the word of enough guardians and the new key. Until then the main key alone can stop it. */
  recovery: seconds,
  /** After such a stop nothing leaves for so long, so that more guardians can say who it belongs to. */
  appeal: seconds,
  /** Between the word of as many guardians as overrule the main key, and the new key. The main key alone can't stop it. */
  overrule: seconds,
  /** The shortest silence after which an heir may come forward. */
  silence: seconds,
  /** Between the heir's word and the account changing hands. */
  notice: seconds,
  /** So long after the main key was last used the everyday key says that the owner is there. Absent: an older contract, where it always does. */
  key: seconds.optional(),
});

/**
 * One network a protected account can be made on. `ready` only when the code at the address is the code this build
 * knows. `unread` says the network's node gave no answer, `other_code` that something else stands there: make nothing
 * and send nothing in either case.
 */
export const protectedAccountPlaceSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('ready'),
    chainId: z.number().int().positive(),
    keeper: address,
    waits: protectedAccountWaitsSchema,
    /** The coins there that our own setting counts as one dollar each. A limit in dollars stands on the first. Empty: nobody has said which are. */
    dollars: z.array(z.object({ token: address, symbol: z.string().min(1).max(24), decimals: z.number().int().min(0).max(18) })),
    /** Up to so many of the first of these dollars one press puts into a person's own wallet (`PROTOCOL_PROTECTED_ACCOUNT_FILL`). Only on a network of ours whose coins are worth nothing. Absent: none are given. */
    fills: z
      .string()
      .regex(/^[1-9]\d{0,8}$/)
      .optional(),
    /**
     * What else an account can go with today, besides the wallet we made as the everyday one. `brought wallet`: one that somebody brings. `heir`: whoever
     * inherits it, whose wallet owns it from then on. Absent: neither. The service refuses it too.
     */
    lets: z.array(z.enum(['brought wallet', 'heir'])).optional(),
  }),
  z.object({ state: z.enum(['unread', 'other_code']), chainId: z.number().int().positive() }),
]);
export type ProtectedAccountPlace = z.infer<typeof protectedAccountPlaceSchema>;

const base = {
  service: 'svc-protocol',
  module: 'protocol',
  transport: 'trpc',
  access: { caller: 'scope', scope: 'protocol:read', module: 'protocol', plane: 'protocol', person: true },
} as const;

export const PROTOCOL_PROTECTED_ACCOUNT_WHERE = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.where',
  kind: 'query',
  path: 'protectedAccount.where',
  refusals: {},
  input: NO_INPUT,
  /** Empty while it is switched off, which is what a blank setting means. */
  output: z.object({ places: z.array(protectedAccountPlaceSchema) }),
  samples: [{ verdict: 'accept' }],
});

const WALLET = '0x00000000000000000000000000000000000da11e';
/**
 * On a network of ours nobody can buy dollars, so this puts some into the person's own wallet, up to `fills` of the place. A wallet that holds that much
 * gets none, so asking twice after a lost answer gives nothing twice. Any other network refuses.
 */
export const PROTOCOL_PROTECTED_ACCOUNT_FILL = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.fill',
  kind: 'mutation',
  path: 'protectedAccount.fill',
  refusals: {
    'protocol.protected_account_unavailable': 'PRECONDITION_FAILED',
    'protocol.protected_account_no_fill': 'PRECONDITION_FAILED',
    'protocol.protected_account_not_your_wallet': 'FORBIDDEN',
    'protocol.protected_account_filled_today': 'TOO_MANY_REQUESTS',
  },
  input: z.object({ chainId: z.number().int().positive(), wallet: address }),
  /** What the wallet holds now, in whole dollars and their parts. */
  output: z.object({ holds: z.string().regex(/^\d+(\.\d+)?$/) }),
  samples: [
    { verdict: 'accept', input: { chainId: 84_532, wallet: WALLET } },
    { verdict: 'refuse', input: { chainId: 84_532, wallet: '0x12' } },
  ],
});

/** So many accounts one person may follow: their own, and those they are a guardian or the heir of. */
export const PROTECTED_ACCOUNTS_FOLLOWED = 20;
const account = z.object({ chainId: z.number().int().positive(), account: address });
const ACCOUNT = { chainId: 84_532, account: '0x00000000000000000000000000000000000a11ce' };
/** A key somebody shows by what it signed for them: `Warn`, with their own id in it (`keeper/warnings.ts`). */
export const protectedAccountKeyShownSchema = z.object({ key: address, signature: z.string().regex(/^0x[0-9a-fA-F]{130}$/) });
const followed = z.object({
  /**
   * `keys`: those this person showed they hold, for this account. `own`: the one of them that owned it when they showed it, and that alone tells their
   * other devices that it is theirs. Null: they never said so, or it went to another key since. None from a service that doesn't say it yet.
   */
  accounts: z.array(account.extend({ keys: z.array(address).default([]), own: address.nullable().default(null) })),
});

/** The accounts this person is warned about: a payment that waits, a recovery, the heir, a long silence. */
export const PROTOCOL_PROTECTED_ACCOUNT_FOLLOWED = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.followed',
  kind: 'query',
  path: 'protectedAccount.followed',
  refusals: {},
  input: NO_INPUT,
  output: followed,
  samples: [{ verdict: 'accept' }],
});

/**
 * It gives no right over the account, and everything it tells is public on the chain. Being told of it is all the same only for those it names, by a wallet
 * of theirs that is known here or by a key they show: `shown.signature` is what that key signed for this person (`Warn`, `keeper/warnings.ts`).
 * Asked twice, it is followed once.
 */
export const PROTOCOL_PROTECTED_ACCOUNT_FOLLOW = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.follow',
  kind: 'mutation',
  path: 'protectedAccount.follow',
  refusals: {
    'protocol.protected_account_unavailable': 'PRECONDITION_FAILED',
    'protocol.protected_account_unknown': 'NOT_FOUND',
    'protocol.protected_account_not_in_it': 'FORBIDDEN',
    'protocol.protected_accounts_full': 'PRECONDITION_FAILED',
  },
  input: account.extend({ shown: protectedAccountKeyShownSchema.optional() }),
  output: followed,
  samples: [
    { verdict: 'accept', input: ACCOUNT },
    { verdict: 'accept', input: { ...ACCOUNT, shown: { key: ACCOUNT.account, signature: `0x${'0b'.repeat(65)}` } } },
    { verdict: 'refuse', input: { ...ACCOUNT, shown: { key: ACCOUNT.account, signature: '0x' } } },
    { verdict: 'refuse', input: { ...ACCOUNT, account: '0x12' } },
  ],
});

/**
 * Whether money sent there stays this person's own, so that no limit counts it. The wallet service decides it the same way right before a wallet signs. This
 * tells the app beforehand, and opens nothing by itself. False as well when nobody can say, and for an account of somebody else.
 */
export const PROTOCOL_PROTECTED_ACCOUNT_STAYS = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.stays',
  kind: 'query',
  path: 'protectedAccount.stays',
  refusals: {},
  input: account,
  output: z.object({ stays: z.boolean() }),
  samples: [
    { verdict: 'accept', input: ACCOUNT },
    { verdict: 'refuse', input: { ...ACCOUNT, account: '0x12' } },
  ],
});

/** Ends the warnings, and says so in a last one: whoever holds only the sign-in can't switch them off in silence. */
export const PROTOCOL_PROTECTED_ACCOUNT_UNFOLLOW = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.unfollow',
  kind: 'mutation',
  path: 'protectedAccount.unfollow',
  refusals: {},
  input: account,
  output: followed,
  samples: [
    { verdict: 'accept', input: ACCOUNT },
    { verdict: 'refuse', input: { ...ACCOUNT, chainId: 0 } },
  ],
});
