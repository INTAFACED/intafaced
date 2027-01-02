/** Reading a protected account, handing in what the person's own key signed, and collecting what guardians sign. None of it can move money without them. */
import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { protectedAccountKeyShownSchema } from './protocol-protected-account-procedures.js';

const address = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const hex = z.string().regex(/^0x(?:[0-9a-fA-F]{2})*$/);
const hash = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
/** In the smallest units of the token, written out: a million dollars has more digits than a number keeps. */
const units = z.string().regex(/^\d{1,78}$/);
const chainId = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
/** Seconds since 1970, by the network's own clock: every wait is counted by that one. */
const time = z.number().int().nonnegative();

/** What the owner's key can ask for, and what the contract says happened. The zero address as a token is the network's own coin. */
const act = {
  pay: z.object({ what: z.literal('pay'), token: address, to: address, amount: units }),
  limit: z.object({ what: z.literal('limit'), token: address, perDay: units, perPayee: units }),
  cap: z.object({ what: z.literal('cap'), token: address, payee: address, perDay: units }),
  guardians: z.object({
    what: z.literal('guardians'),
    guardians: z.array(address),
    threshold: z.number().int().nonnegative(),
    overrule: z.number().int().nonnegative(),
  }),
  /** Null: nobody. */
  heir: z.object({ what: z.literal('heir'), heir: address.nullable(), silence: time }),
  owner: z.object({ what: z.literal('owner'), owner: address }),
  leave: z.object({ what: z.literal('leave'), to: address }),
};
export const protectedAccountAskSchema = z.discriminatedUnion('what', [
  act.pay,
  act.limit,
  act.cap,
  act.guardians,
  act.heir,
  act.owner,
  act.leave,
  /** A call this build doesn't know. Say that something waits, never that nothing does. */
  z.object({ what: z.literal('unknown') }),
]);
export type ProtectedAccountAsk = z.infer<typeof protectedAccountAskSchema>;

/** What somebody may take: one coin, so much a day and in all, until an end, and only these payees. None named: anybody. */
const terms = { who: address, token: address, perDay: units, total: units, until: time, payees: z.array(address) };
export const protectedAccountAllowanceSchema = z.object({
  /** What is left of `total`. */ ...terms,
  /** What goes now, with the day's limit of the account and everything else that holds it. To one of several payees it can be less. */
  left: units,
});
export type ProtectedAccountAllowance = z.infer<typeof protectedAccountAllowanceSchema>;

/** `block`: the one it is in. Absent: an older service, which doesn't say it. */
const block = z.number().int().nonnegative().optional();
const happened = { at: time, tx: hash, block };
export const protectedAccountChangeSchema = z.discriminatedUnion('what', [
  act.limit.extend(happened),
  act.cap.extend(happened),
  act.guardians.extend(happened),
  act.heir.extend(happened),
  act.leave.extend(happened),
  z.object({ what: z.literal('made'), owner: address, ...happened }),
  z.object({ what: z.literal('daily'), daily: address.nullable(), ...happened }),
  /** An allowance was given, or another one in its place. Nothing a day: it ended. */
  z.object({ what: z.literal('allowed'), ...terms, ...happened }),
  /** One call ended the everyday wallet, every allowance and all that waited. */
  z.object({ what: z.literal('stopped all'), by: address, ...happened }),
  z.object({ what: z.literal('paid'), token: address, to: address, amount: units, by: address, ...happened }),
  z.object({ what: z.literal('asked'), from: time, asked: protectedAccountAskSchema, ...happened }),
  /** `until`: so long nothing leaves, because more guardians may still speak. Null: it is over. */
  z.object({ what: z.literal('stopped'), until: time.nullable(), ...happened }),
  z.object({ what: z.literal('named'), owner: address, from: time, byGuardians: z.boolean(), overrules: z.boolean(), ...happened }),
  /** Limits, caps, guardians, the heir and the everyday key from before this count no more. */
  z.object({ what: z.literal('cleared'), ...happened }),
  z.object({ what: z.literal('heir waits'), heir: address, from: time, ...happened }),
  z.object({ what: z.literal('taken'), before: address, owner: address, ...happened }),
]);
export type ProtectedAccountChange = z.infer<typeof protectedAccountChangeSchema>;

export const protectedAccountStateSchema = z.object({
  owner: address,
  daily: address.nullable(),
  guardians: z.array(address),
  /** How many of them it takes. Zero: there are none. */
  threshold: z.number().int().nonnegative(),
  /** How many of them overrule the main key: more than `threshold` and more than half. Zero: it always has the last word. */
  overrule: z.number().int().nonnegative(),
  /** With so many of them the main key stops a claim that overrules it: the rest are too few then. Zero: there can't be such a claim. */
  stand: z.number().int().nonnegative(),
  heir: address.nullable(),
  silence: time,
  lastSeen: time,
  /** When the main key was last used. Absent: an older service, or nobody has written it down yet, and the next use of either key does. */
  keySeen: time.optional(),
  /** When the heir may take it. Null: no notice was given. */
  heirFrom: time.nullable(),
  /** A new key is named and may still take the account. `overrules`: the main key can't stop it alone, only with `stand` guardians. */
  next: z.object({ owner: address, from: time, until: time, byGuardians: z.boolean(), overrules: z.boolean() }).nullable(),
  /** It is disputed whose account this is: until then nothing leaves and nothing is set. Null: it isn't. */
  disputedUntil: time.nullable(),
  /** Goes up with every claim, and with another owner or other guardians. It is part of what guardians sign, so nothing from before counts. */
  claim: units,
  /** Also those that ran out. Absent: an older service, which knows none. */
  allowances: z.array(protectedAccountAllowanceSchema).optional(),
});

export const protectedAccountTokenSchema = z.object({
  token: address,
  /** As the token calls itself, which proves nothing about it. Null: it doesn't say. */
  symbol: z.string().max(24).nullable(),
  decimals: z.number().int().min(0).max(36).nullable(),
  /** Null: it couldn't be read, which is never zero. */
  holds: units.nullable(),
  perDay: units,
  perPayee: units,
  /** What the everyday key can still pay out of the day's limit, to however many addresses. */
  left: units,
  caps: z.array(z.object({ payee: address, perDay: units })),
});
export type ProtectedAccountToken = z.infer<typeof protectedAccountTokenSchema>;

export const protectedAccountViewSchema = z.object({
  now: time,
  /** Everything here is of this one block, so it can be compared with what else was read of that network. */
  block,
  /** Null: no protected account has that address. */
  state: protectedAccountStateSchema.nullable(),
  tokens: z.array(protectedAccountTokenSchema),
  /** What was asked for and can still be carried out: the same `call` again once `from` has come. */
  waiting: z.array(
    z.object({
      id: hash,
      from: time,
      until: time,
      call: hex,
      asked: protectedAccountAskSchema,
      /** When it was asked for. Absent: an older service. */
      since: time.optional(),
      /** The guardian who agreed to it, so that it can be done sooner. `from` says so already. */
      agreedBy: address.optional(),
    }),
  ),
  /** The newest first. */
  changes: z.array(protectedAccountChangeSchema),
  /** False: older changes, or caps of single payees, may be missing here. */
  whole: z.boolean(),
  /**
   * What was paid into it lately, as the contracts of these tokens tell it: everything from `since` up to this very block. Absent: an older service, or
   * nobody could read it.
   */
  came: z
    .object({
      since: time,
      tokens: z.array(address),
      all: z.array(z.object({ token: address, from: address, amount: units, at: time, tx: hash, block: z.number().int().nonnegative() })),
    })
    .optional(),
});
export type ProtectedAccountView = z.infer<typeof protectedAccountViewSchema>;

/**
 * Why a call can't be made now. `frozen`: whoever asks has frozen their account, and `freeze unread`: nobody could say whether they have. Then our service
 * hands in nothing that takes money out or loosens the account. `stopped`: payments are stopped for everybody, and this one pays somebody. `brought wallet` and `heir`: it would go with a wallet that can't be that yet (`lets` of the
 * place), and `wallet unread`: nobody could say whose wallet it is. The rest is the contract's own answer. `too soon` says from when it won't, `disputed` until when it is open whose account this is, `over limit` how much would still go.
 */
export const protectedAccountCheckSchema = z.discriminatedUnion('is', [
  z.object({
    is: z.literal('good'),
    nonce: z.number().int().nonnegative(),
    /**
     * So many that this key sent before are with the network and in no block yet. `nonce` comes after them, but a stop and a sign of life take the first
     * number that no block has, with a fee that puts them in the place of what waits there.
     */
    ahead: z.number().int().nonnegative(),
    gas: units,
    maxFeePerGas: units,
    maxPriorityFeePerGas: units,
    /** What this key holds of the network's own coin, and the most that this call can cost it. */
    has: units,
    costs: units,
  }),
  z.discriminatedUnion('why', [
    z.object({
      is: z.literal('refused'),
      why: z.enum([
        'not yours',
        'not allowed',
        'not paid',
        'unknown',
        'frozen',
        'freeze unread',
        'stopped',
        'still out',
        'brought wallet',
        'heir',
        'wallet unread',
      ]),
    }),
    z.object({ is: z.literal('refused'), why: z.literal('too soon'), from: time }),
    z.object({ is: z.literal('refused'), why: z.literal('disputed'), until: time }),
    z.object({ is: z.literal('refused'), why: z.literal('over limit'), left: units }),
  ]),
]);
export type ProtectedAccountCheck = z.infer<typeof protectedAccountCheckSchema>;

const base = {
  service: 'svc-protocol',
  module: 'protocol',
  transport: 'trpc',
  access: { caller: 'scope', scope: 'protocol:read', module: 'protocol', plane: 'protocol', person: true },
} as const;
/** The network or its contract can't be read now. After a `send` it can still have gone out: ask `landed`. */
const AWAY = { 'protocol.protected_account_unavailable': 'PRECONDITION_FAILED' } as const;
const [CHAIN, ACCOUNT, KEY] = [84_532, '0x00000000000000000000000000000000000a11ce', '0x0000000000000000000000000000000000000b0b'];
const SHORT = '0x12';

export const PROTOCOL_PROTECTED_ACCOUNT_LOOK = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.look',
  kind: 'query',
  path: 'protectedAccount.look',
  refusals: AWAY,
  /** `tokens`: those the app knows, so that one that was sent in before it had a limit is seen too. */
  input: z.object({ chainId, account: address, tokens: z.array(address).max(10) }),
  output: protectedAccountViewSchema,
  samples: [
    { verdict: 'accept', input: { chainId: CHAIN, account: ACCOUNT, tokens: [] } },
    { verdict: 'refuse', input: { chainId: CHAIN, account: SHORT, tokens: [] } },
  ],
});

/** The accounts this key owns now. */
export const PROTOCOL_PROTECTED_ACCOUNT_HELD = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.held',
  kind: 'query',
  path: 'protectedAccount.held',
  refusals: AWAY,
  input: z.object({ chainId, owner: address }),
  output: z.object({ accounts: z.array(address) }),
  samples: [
    { verdict: 'accept', input: { chainId: CHAIN, owner: KEY } },
    { verdict: 'refuse', input: { chainId: CHAIN, owner: SHORT } },
  ],
});

/** Tries a call to the contract without sending it, and says what sending it takes. */
export const PROTOCOL_PROTECTED_ACCOUNT_CHECK = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.check',
  kind: 'query',
  path: 'protectedAccount.check',
  refusals: AWAY,
  input: z.object({ chainId, from: address, data: hex.max(8_192) }),
  output: protectedAccountCheckSchema,
  samples: [
    { verdict: 'accept', input: { chainId: CHAIN, from: KEY, data: '0x12345678' } },
    { verdict: 'refuse', input: { chainId: CHAIN, from: KEY, data: '0x123' } },
  ],
});

/** Hands on a transaction the person's own key signed, to our contract and nowhere else. The same one twice goes in once. */
export const PROTOCOL_PROTECTED_ACCOUNT_SEND = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.send',
  kind: 'mutation',
  path: 'protectedAccount.send',
  /**
   * `call_refused`: it surely isn't on its way. `frozen` and `freeze_unread`: this time it wasn't handed in, because the account is frozen or nobody
   * could say whether it is. `stopped`: payments are stopped for everybody, and this one pays somebody. `brought_wallet`, `heir_later` and `wallet_unread`: the same for a wallet that can't be the everyday one or the owner yet.
   * `still_out`: the same thing was handed in before under another number and can still go through. `gave_way`: a stop took its
   * place. `fee_too_low`: a stop needs a higher fee to take the place of what waits there. After any other answer it can be on its way.
   */
  refusals: {
    ...AWAY,
    'protocol.protected_account_call_refused': 'BAD_REQUEST',
    'protocol.protected_account_too_many': 'TOO_MANY_REQUESTS',
    'protocol.protected_account_frozen': 'PRECONDITION_FAILED',
    'protocol.protected_account_freeze_unread': 'PRECONDITION_FAILED',
    'protocol.protected_account_stopped': 'PRECONDITION_FAILED',
    'protocol.protected_account_brought_wallet': 'PRECONDITION_FAILED',
    'protocol.protected_account_heir_later': 'PRECONDITION_FAILED',
    'protocol.protected_account_wallet_unread': 'PRECONDITION_FAILED',
    'protocol.protected_account_still_out': 'PRECONDITION_FAILED',
    'protocol.protected_account_gave_way': 'PRECONDITION_FAILED',
    'protocol.protected_account_fee_too_low': 'PRECONDITION_FAILED',
  },
  input: z.object({ chainId, signed: hex.max(16_384) }),
  output: z.object({ hash }),
  samples: [
    { verdict: 'accept', input: { chainId: CHAIN, signed: '0x02' } },
    { verdict: 'refuse', input: { chainId: CHAIN, signed: '' } },
  ],
});

/**
 * Every payment of exactly this kind that one key took out of an account, as the contract itself wrote it down, however long ago. Whoever has no hash of
 * what they asked for finds out by it whether it went through.
 */
export const PROTOCOL_PROTECTED_ACCOUNT_PAID = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.paid',
  kind: 'query',
  path: 'protectedAccount.paid',
  refusals: AWAY,
  input: z.object({ chainId, account: address, by: address, token: address, to: address, amount: units }),
  output: z.object({
    /** Everything up to and with this block was read. */
    block: z.number().int().nonnegative(),
    /** False: some of what the account ever did is missing, so what isn't here can still have happened. */
    whole: z.boolean(),
    /** The newest first, and no more than the newest fifty. */
    txs: z.array(hash).max(50),
  }),
  samples: [
    { verdict: 'accept', input: { chainId: CHAIN, account: ACCOUNT, by: KEY, token: KEY, to: KEY, amount: '1' } },
    { verdict: 'refuse', input: { chainId: CHAIN, account: ACCOUNT, by: SHORT, token: KEY, to: KEY, amount: '1' } },
  ],
});

export const PROTOCOL_PROTECTED_ACCOUNT_LANDED = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.landed',
  kind: 'query',
  path: 'protectedAccount.landed',
  refusals: AWAY,
  input: z.object({ chainId, hash }),
  /** `unseen`: the network doesn't know it, now. */
  output: z.object({ state: z.enum(['unseen', 'waiting', 'done', 'failed']) }),
  samples: [
    { verdict: 'accept', input: { chainId: CHAIN, hash: `0x${'ab'.repeat(32)}` } },
    { verdict: 'refuse', input: { chainId: CHAIN, hash: SHORT } },
  ],
});

/**
 * One request to bring somebody back: which account, to which new key, whether the guardians want to overrule the main key, and until when the signatures
 * count. With the owner of now as `newOwner` the guardians say the opposite, about the claim that runs: that the account is in the right hands.
 */
const recovery = z.object({ chainId, account: address, newOwner: address, overrules: z.boolean(), deadline: time });
const RECOVERY = { chainId: CHAIN, account: ACCOUNT, newOwner: KEY, overrules: false, deadline: 1_800_000_000 };
const vouched = z.object({
  /** Null: no such account, its guardians can't do that, or the deadline has passed and nothing signed until then counts. */
  claim: units.nullable(),
  /** How many it takes. */
  threshold: z.number().int().nonnegative(),
  /** Only of those who are guardians now, and for this claim. Ascending by signer. */
  signatures: z.array(z.object({ signer: address, signature: hex })),
});

export const PROTOCOL_PROTECTED_ACCOUNT_VOUCHED = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.vouched',
  kind: 'query',
  path: 'protectedAccount.vouched',
  refusals: AWAY,
  input: recovery,
  output: vouched,
  samples: [
    { verdict: 'accept', input: RECOVERY },
    { verdict: 'refuse', input: { ...RECOVERY, newOwner: SHORT } },
  ],
});

/**
 * What this key asked its guardians and at least one has signed, while it still counts. The device that asked can have forgotten it, and nobody signs a
 * second time for that. None for whoever doesn't show the key.
 */
export const PROTOCOL_PROTECTED_ACCOUNT_ASKING = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.asking',
  kind: 'query',
  path: 'protectedAccount.asking',
  refusals: AWAY,
  input: z.object({ chainId, shown: protectedAccountKeyShownSchema }),
  output: z.object({ requests: z.array(z.object({ account: address, overrules: z.boolean(), deadline: time })) }),
  samples: [
    { verdict: 'accept', input: { chainId: CHAIN, shown: { key: KEY, signature: `0x${'0b'.repeat(65)}` } } },
    { verdict: 'refuse', input: { chainId: CHAIN, shown: { key: KEY, signature: '0x' } } },
  ],
});

/** Keeps a guardian's signature for whoever asked. Anything that isn't one is refused, so nobody fills the list with noise. */
export const PROTOCOL_PROTECTED_ACCOUNT_VOUCH = defineProcedure({
  ...base,
  name: 'protocol.protectedAccount.vouch',
  kind: 'mutation',
  path: 'protectedAccount.vouch',
  refusals: { ...AWAY, 'protocol.protected_account_not_a_guardian': 'FORBIDDEN' },
  input: recovery.extend({ signer: address, signature: hex.max(4_096) }),
  output: vouched,
  samples: [
    { verdict: 'accept', input: { ...RECOVERY, signer: KEY, signature: '0x00' } },
    { verdict: 'refuse', input: { ...RECOVERY, signer: SHORT, signature: '0x00' } },
  ],
});
