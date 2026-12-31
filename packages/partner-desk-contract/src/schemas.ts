import { z } from 'zod';

/** An amount on the wire: a decimal string, never a number. */
export const decimalString = z.string().regex(/^-?\d{1,20}(\.\d{1,18})?$/, 'a decimal string with at most 18 decimal places');
/** Zero passes here and is refused by name (`order.size_invalid`, `order.price_invalid`). */
export const unsignedDecimalString = z
  .string()
  .regex(/^\d{1,20}(\.\d{1,18})?$/, 'an unsigned decimal string with at most 18 decimal places');
export const addressString = z.string().regex(/^0x[0-9a-fA-F]{40}$/, 'a 0x address');
export const signatureString = z.string().regex(/^0x[0-9a-fA-F]{130}$/, 'a 65-byte signature in hex');
export const instantString = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/, 'a UTC instant with milliseconds');
export const uuidString = z.string().guid();

const EMOJI = '\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\p{Regional_Indicator}';
/**
 * The name of a group, in any language. It begins with a letter, a number, an emoji or a bracket, so that no table takes it for a formula. Nothing in it
 * is invisible or turns the text around: what a member reads is what the leader wrote.
 */
const written = (first: string, most: number, words: string) =>
  z
    .string()
    .regex(
      new RegExp(
        `^[\\p{L}\\p{N}${EMOJI}${first}](?:[\\p{L}\\p{M}\\p{N}${EMOJI} .,:;!?&+/#%*@()'"‘’“”«»·_–—-]|\\u200d[${EMOJI}]){0,${most - 1}}$`,
        'u',
      ),
      words,
    );
export const groupName = written('(', 60, 'a name of at most 60 characters that begins with a letter or a number');
/** What a leader's members know them by, for example a handle. The leader wrote it and nobody has checked it. */
export const leaderName = written('@(', 40, 'a name or handle of at most 40 characters');
/** One way of writing it: a hand types a space twice, and two keyboards make the same accent differently. */
export const tidyName = (name: string): string => name.normalize('NFC').replace(/\s+/gu, ' ').trim();

/** `share` counts thousandths of a percent of the app fee, as the venue does: 50000 is half, 100000 is all of it. */
export const recipientSchema = z.object({ address: addressString, share: z.number().int() });

export const sessionChallengeSchema = z.object({ nonce: z.string(), message: z.string(), expiresAt: instantString });
export const sessionSchema = z.object({ token: z.string(), address: addressString, expiresAt: instantString });

export const termsSchema = z.object({
  feePercent: z.string(),
  feePerThousandDollars: decimalString,
  maximumFeePercent: z.string(),
  maximumPerThousandDollars: decimalString,
  recipients: z.array(
    z.object({ address: addressString, share: z.number().int(), sharePercent: z.string(), perThousandDollars: decimalString }),
  ),
  intafacedPerThousandDollars: decimalString,
  /** An early leader's larger part ends by itself on this day, and this is who gets what from then on. The member's fee stays the same. */
  change: z
    .object({
      on: instantString,
      recipients: z.array(z.object({ address: addressString, share: z.number().int(), sharePercent: z.string() })),
    })
    .nullable()
    .default(null),
  words: z.array(z.string()),
});

export const inviteSchema = z.object({
  deskId: uuidString,
  name: z.string(),
  leader: addressString,
  /** The name or handle the leader wrote. Say with it that nobody has checked it. Null: they gave none. */
  ledBy: z.string().nullable().default(null),
  splitVersion: z.number().int(),
  terms: termsSchema,
});

export const splitSchema = z.object({
  version: z.number().int(),
  /** The app fee in tenths of a basis point: 50 is 0.05%. */
  feeTenthsBp: z.number().int(),
  recipients: z.array(recipientSchema),
  createdAt: instantString,
});

/** How much of the app fee a leader may give out, and until when. */
export const leaderPartSchema = z.object({
  /** In thousandths of a percent, like every share: 60000 is 60%. */
  share: z.number().int(),
  sharePercent: z.string(),
  /** An early leader's part holds until then. Null: it has no end, or their time has not begun. */
  until: instantString.nullable(),
  afterwardsPercent: z.string().nullable(),
  /** What the leader should know now: that they are an early one, that the end is near, or that it has come. */
  notice: z.string().nullable(),
});

/**
 * What a leader knows a member by: the first who joined the desk is 1, the next one 2, and that never changes, also after leaving and coming
 * back. It is counted, and not made from the address.
 */
const memberNumber = z.number().int().min(1);

/** Tells one post of a leader from another. The leader's own page makes it, and it says nothing about anybody. */
export const postMark = z.string().regex(/^[A-Za-z0-9]{4}$/, 'a mark of four letters or numbers');

/** Two digits that count, cut and never rounded up: 119.7 is "about 110". An exact sum, or one that moves with every trade, would lead back to a single trade. */
const aboutString = decimalString;

/**
 * What a leader gets, and all of it. Never here, nor in the statement: a member's address, a single trade or order, its market, its minute,
 * its size, or how many trades somebody made. Every object is strict, so that whoever adds a field has to decide that.
 */
export const deskSchema = z.strictObject({
  id: uuidString,
  name: z.string(),
  leader: addressString,
  ledBy: z.string().nullable().default(null),
  status: z.string(),
  inviteCode: z.string(),
  openedAt: instantString,
  split: splitSchema,
  terms: termsSchema,
  /** As they stood at the last full hour. Whoever joined since then is not among them yet. */
  members: z.array(
    z.strictObject({
      member: memberNumber,
      /** False: has left the desk. What they brought stays. */
      here: z.boolean(),
      /** Hyperliquid held exactly the maximum this member agreed to, at the last full hour. */
      feeSigned: z.boolean(),
      /** A trade of theirs is in a closed day. */
      trades: z.boolean(),
      /** The leader's part of what this member paid since joining, in USDC, from closed days only. */
      broughtAbout: aboutString,
      /** In practice alone: one of the six people who aren't real. */
      madeUp: z.boolean().default(false),
    }),
  ),
  /** Of the members who are here. */
  group: z.strictObject({ members: z.number().int(), feeSigned: z.number().int(), trading: z.number().int() }),
  /** How many people came by which post of the leader, as it stood at the last full hour. `trade` is the mark in that post's link, null the link without one. */
  joinedFrom: z.array(z.strictObject({ trade: postMark.nullable(), joined: z.number().int().positive() })),
  /** The leader's part of the app fee in USDC. */
  earned: z.strictObject({
    /** In practice alone: rounded, renewed each full hour, and only once five members have traded today. Otherwise null, and `words` says when it is counted. */
    today: z.strictObject({ about: aboutString.nullable(), until: instantString.nullable(), words: z.string() }),
    /** To the last decimal, over the closed days of this month. */
    month: decimalString,
    /** To the last decimal, over all closed days. */
    total: decimalString,
    /** What of `total` came from made-up people. */
    madeUp: decimalString.default('0'),
    /** How many days with trades are closed, and the last one of them. */
    closedDays: z.number().int(),
    lastClosedDay: z.string().nullable(),
  }),
  howToClaim: z.string(),
  /** Null when the owner's settings are not complete. */
  leaderPart: leaderPartSchema.nullable().default(null),
  /**
   * In practice alone, where the money isn't real: how the leader's own close of today stands. Whether anybody has traded today is not in it.
   * Null everywhere else: there a day closes by itself.
   */
  closeToday: z
    .strictObject({
      state: z.enum(['ready', 'closing', 'closed']),
      /** Up to when today was counted. Null while it is `ready`. */
      upTo: instantString.nullable(),
      /** While it is `closing` and an order has no answer from the exchange yet: by then it is certain what became of it. Null: no order is waited for. */
      waitsUntil: instantString.nullable().default(null),
      /** The UTC day that a press closes: the one before, if it has trades and still waits for its hour. Else today. */
      next: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    })
    .nullable()
    .default(null),
  /**
   * In practice alone: the people who aren't real, as they stand now. `in`: how many of them have joined. `free`: the places that are left, each
   * for one of them. Null everywhere else.
   */
  madeUp: z
    .strictObject({ in: z.number().int(), free: z.array(z.number().int()) })
    .nullable()
    .default(null),
});

/** So many made-up people a group can have, once. */
export const MADE_UP_PEOPLE = 6;

export const versionedTermsSchema = z.object({ version: z.number().int(), terms: termsSchema });

/** EIP-712 data for a wallet. Whole numbers travel as strings. */
export const typedDataSchema = z.object({
  domain: z.object({ name: z.string(), version: z.string(), chainId: z.number().int(), verifyingContract: addressString }),
  types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
  primaryType: z.string(),
  message: z.record(z.string(), z.string()),
});

/**
 * Which attempt to send this is: send it along, and take the next one from `details.attempt` whenever a refusal says "Nothing was sent". An
 * attempt with an older number sends nothing, however late it arrives.
 */
export const attemptNumber = z.number().int().min(0).default(0);

export const approvalRequestSchema = z.object({
  approvalId: uuidString,
  deskId: uuidString,
  kind: z.enum(['approve', 'withdraw']),
  maximumFeePercent: z.string(),
  builder: addressString,
  typedData: typedDataSchema,
  attempt: attemptNumber,
});

export const membershipSchema = z.object({
  deskId: uuidString,
  account: addressString,
  terms: termsSchema,
  /** The terms this member has now said yes to. */
  splitVersion: z.number().int(),
  /** Null when the maximum fee did not rise: then there is nothing to sign. */
  approval: approvalRequestSchema.nullable(),
});
export const approvalResultSchema = z.object({
  approvalId: uuidString,
  /** `confirmed` only when Hyperliquid itself now holds exactly the asked maximum. */
  state: z.enum(['confirmed', 'rejected', 'unknown']),
  /** The maximum Hyperliquid holds right now, whatever was asked. */
  heldMaximumFeePercent: z.string(),
  detail: z.string().nullable(),
});

export const prepareOrderSchema = z.object({
  /** The venue's own name of a perpetual market, for example BTC. */
  coin: z.string().min(1).max(32),
  side: z.enum(['buy', 'sell']),
  size: unsignedDecimalString,
  limitPrice: unsignedDecimalString,
  tif: z.enum(['Gtc', 'Ioc', 'Alo']),
  reduceOnly: z.boolean(),
});

export const orderStateSchema = z.enum([
  'prepared',
  'signed',
  'sent',
  'unconfirmed',
  'open',
  'filled',
  'canceled',
  'rejected',
  'not_placed',
]);

export const orderSchema = z.object({
  id: uuidString,
  deskId: uuidString,
  splitVersion: z.number().int(),
  state: orderStateSchema,
  coin: z.string(),
  side: z.enum(['buy', 'sell']),
  size: decimalString,
  limitPrice: decimalString,
  tif: z.enum(['Gtc', 'Ioc', 'Alo']),
  reduceOnly: z.boolean(),
  cloid: z.string(),
  venueOrderId: z.string().nullable(),
  venueSays: z.string().nullable(),
  /** Something the member must know, for example that an order called not placed was found after all. */
  notice: z.string().nullable(),
  /** False when a fill carries another app fee than the agreed one. Null while nothing has filled. */
  feeAsAgreed: z.boolean().nullable(),
  /** Safe to try again under a new key: the venue refused it, or two full looks found no trace of it. */
  mayRetryWithNewKey: z.boolean(),
  /** It was sent, or may have been, and nobody can say yet how it ends. Until then no other order should be placed in its stead. */
  inDoubt: z.boolean(),
  /** While it is in doubt: the earliest moment at which it can be said. Null as well when nobody can name one: `notice` says why. */
  knownFrom: instantString.nullable(),
  /**
   * Only when Hyperliquid answers and contradicts itself, for longer than an old answer can explain: what does not fit, in words. Then,
   * and only then, a member may decide to place another order without knowing. Null while Hyperliquid cannot be reached.
   */
  contradiction: z.string().nullable(),
  expiresAt: instantString,
  filledSize: decimalString,
  venueFee: decimalString,
  appFee: decimalString,
  fills: z.array(
    z.object({
      tradeId: z.string(),
      at: instantString,
      price: decimalString,
      size: decimalString,
      venueFee: decimalString,
      appFee: decimalString,
    }),
  ),
  paid: z.array(z.object({ address: addressString, role: z.enum(['recipient', 'intafaced']), amount: decimalString })),
});

export const preparedOrderSchema = z.object({
  order: orderSchema,
  /** What is hashed, word for word. The signer can hash it again and compare. */
  actionJson: z.string(),
  nonce: z.string(),
  expiresAfter: z.string(),
  typedData: typedDataSchema,
  digest: z.string(),
  attempt: attemptNumber,
});

/**
 * `matched`: for this period the exchange credited exactly what the trades add up to, to the last decimal. That proves each trade as
 * long as only INTAFACED pays the address. `adds_up`: the sums agree so far, in a period that is not closed yet. That proves nothing:
 * a trade that is listed late can still change it. `mismatch`: more or less than the trades, see `differences`. `pending`: too early to say. `not_checkable`: the total could not be read at all.
 */
export const statementResultSchema = z.enum(['matched', 'adds_up', 'not_checkable', 'fee_missing', 'mismatch', 'pending']);

/**
 * One whole day or one whole calendar month (UTC), for the leader. It has numbers once it is closed, and none before: `words` says why. The
 * service compares every trade with what Hyperliquid credited. What the leader gets of it is the outcome. In practice a day that its leader
 * closed by hand ends at `to`, until the whole of it is closed.
 */
export const statementSchema = z.strictObject({
  deskId: uuidString,
  period: z.string(),
  from: instantString,
  to: instantString,
  state: z.enum(['open', 'closed']),
  /** A closed statement that turned out wrong gets a new version. The old ones stay readable with `?version=`, their sums cut to two digits. 0 while it is open. */
  version: z.number().int(),
  versions: z.array(
    z.strictObject({ version: z.number().int(), result: statementResultSchema, /** The full hour of it. */ closedAt: instantString }),
  ),
  /** Null while it is open. */
  result: statementResultSchema.nullable(),
  /** While a close by hand waits for an order without an answer: by then it is certain what became of it. */
  waitsUntil: instantString.nullable().default(null),
  /** What the result means, or why there is none yet. Show it wherever the result is shown. */
  words: z.string(),
  /** The leader's part of the app fee, for all payout addresses together, to the last decimal. Null while it is open. */
  earned: decimalString.nullable(),
  /** Empty while it is open. */
  recipients: z.array(
    z.strictObject({
      address: addressString,
      /** Exact: each trade's app fee times this address's share. */
      earned: decimalString,
      /** What of `earned` came from made-up people. */
      madeUp: decimalString.default('0'),
      /** What Hyperliquid credited for it: `earned` and `difference` together. Null: its total could not be read. */
      credited: decimalString.nullable(),
      /** Above zero: more than the trades add up to. Below: less. */
      difference: decimalString.nullable(),
      result: statementResultSchema,
      /** The result in words, with the condition that a match rests on. */
      words: z.string(),
      /** After a difference: what the leader can do now. Null: nothing. */
      next: z.string().nullable(),
    }),
  ),
});

export const healthSchema = z.object({ ok: z.boolean(), service: z.string() });
export const readySchema = z.object({
  ok: z.boolean(),
  network: z.string(),
  checks: z.array(z.object({ name: z.string(), ok: z.boolean(), detail: z.string() })),
});

export type Recipient = z.infer<typeof recipientSchema>;
export type VersionedTerms = z.infer<typeof versionedTermsSchema>;
export type Terms = z.infer<typeof termsSchema>;
export type LeaderPart = z.infer<typeof leaderPartSchema>;
export type DeskView = z.infer<typeof deskSchema>;
export type InviteView = z.infer<typeof inviteSchema>;
export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;
export type ApprovalResult = z.infer<typeof approvalResultSchema>;
export type MembershipView = z.infer<typeof membershipSchema>;
export type PrepareOrder = z.infer<typeof prepareOrderSchema>;
export type OrderState = z.infer<typeof orderStateSchema>;
export type OrderView = z.infer<typeof orderSchema>;
export type PreparedOrderView = z.infer<typeof preparedOrderSchema>;
export type StatementResult = z.infer<typeof statementResultSchema>;
export type StatementView = z.infer<typeof statementSchema>;
export type TypedDataView = z.infer<typeof typedDataSchema>;
export type ReadyView = z.infer<typeof readySchema>;
