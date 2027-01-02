import { parseAmount } from '@intafaced/money-math';
import { z } from 'zod';

/**
 * WHAT SOMEBODY HAS PROMISED AWAY FROM THEIR OWN WALLET, whichever part of the app they promised it in. It is no balance: what a wallet has, only the
 * network says. A promise ends with a fact that the network shows, and never because a part of the app says so.
 *
 * Everything here is about the dollars in the wallet that the app gave somebody. Each payment is signed by its payer (EIP-3009): the token takes its
 * `nonce` once from that wallet, so that number is what a promise is proven by.
 */

/** Dollars that somebody pays: a decimal text with at most 6 decimals, above zero. Never a JavaScript number. */
export const payAmountSchema = z
  .string()
  .regex(
    /^([1-9]\d{0,11}(\.\d{1,6})?|0\.([1-9]\d{0,5}|0[1-9]\d{0,4}|00[1-9]\d{0,3}|000[1-9]\d{0,2}|0000[1-9]\d?|00000[1-9]))$/,
    'an amount is a decimal text above zero with at most 6 decimals',
  );
/** A sum we report. Wider than what may be promised, so nothing that is stored can make an answer fail. */
export const sumSchema = z.string().regex(/^(0|[1-9]\d{0,19})(\.\d{1,6})?$/);
/** Small letters always, so that one address is one text. */
export const walletSchema = z.string().regex(/^0x[0-9a-f]{40}$/, 'not an address in small letters');
export const nonceSchema = z.string().regex(/^0x[0-9a-f]{64}$/, 'not a payment number in small letters');
export const userSchema = z.string().regex(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/, 'not a person');
/** The network's clock counts whole seconds. */
export const secondSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.0+)?Z$/, 'a time in whole seconds')
  .datetime();
/** What it is about, from the business itself: `payment:<id>`, `membership:<id>:2027-01`. Never random, and never a time of day. */
export const keySchema = z
  .string()
  .regex(/^[a-z][a-z0-9_-]*(:[a-z0-9._-]+)+$/)
  .max(200);

/**
 * The parts of the app that take promises. Each speaks only for its own. What `save` promises goes into the person's own savings: it isn't the token that
 * takes its number but our savings contract, which is where the money goes (`to`). It shows a number in the same words and right before the transfer.
 */
export const ROOMS = ['people-pay', 'get-paid', 'save', 'payouts'] as const;
export const roomSchema = z.enum(ROOMS);
export type Room = (typeof ROOMS)[number];

const ONE_LINE = new RegExp(String.raw`^[^\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]*$`);
/** What the payer reads about it later. It holds nothing about anybody that the payer didn't see. */
export const whatSchema = z.object({
  kind: z.enum(['person', 'link', 'purchase', 'membership', 'refund', 'saving', 'payout']),
  title: z.string().max(200).regex(ONE_LINE, 'one line of plain text'),
  /** What the one who is paid was called then. Null: whoever opens a link. */
  payee: z.string().min(1).max(80).regex(ONE_LINE, 'one line of plain text').nullable(),
});
export type What = z.infer<typeof whatSchema>;

const terms = {
  key: keySchema,
  amount: payAmountSchema,
  /** Where the payer's signature sends it. For a link that is the contract that keeps it. */
  to: walletSchema,
  toUser: userSchema.nullable(),
  nonce: nonceSchema,
  /**
   * The token takes it after this second. Null: at once. Before that day the promise is listed and not subtracted: it leaves the wallet free, and
   * whoever shows what is free can say what will go and when.
   */
  validFrom: secondSchema.nullable(),
  /** The token takes it before this second. */
  diesAt: secondSchema,
  what: whatSchema,
  /** The key of the payment in the same part of the app that this one gives back. All that is given back of it is never more than it was. */
  refunds: keySchema.nullable(),
  /**
   * So much of it comes out of the person's savings, in the same transaction that pays: both happen or neither does. The wallet needs only the rest, and
   * the day's limit counts all of it. Left out: the wallet pays all of it.
   */
  beside: payAmountSchema.optional(),
  /**
   * With a card that its owner shared: the contract of those cards pays, so the token takes the number of that contract, and the dollars come out of `wallet`
   * in the same transaction. Left out: the wallet that pays signed it.
   */
  by: walletSchema.optional(),
};
export const termsSchema = z.object(terms).strict();
export type Terms = z.infer<typeof termsSchema>;

/** One yes of a person can be for several payments, like twelve months. */
export const MOST_AT_ONCE = 12;
export const MOST_CARRIED_AT_ONCE = 100;
const payer = { userId: userSchema, wallet: walletSchema };
const inOrder = (one: { validFrom: string | null; diesAt: string }) =>
  one.validFrom === null || Date.parse(one.validFrom) < Date.parse(one.diesAt);
const isPartOfIt = ({ amount, beside }: { amount: string; beside?: string | undefined }) =>
  beside === undefined || parseAmount(beside) <= parseAmount(amount);
const noTwice = (all: readonly { key: string; nonce: string }[]) =>
  new Set(all.map((one) => one.key)).size === all.length && new Set(all.map((one) => one.nonce)).size === all.length;

/** `signedAt`: when their wallet signed it. Stopped payments that go again are new ones, so what was signed before that gets a no. */
const askSchema = termsSchema.extend({ signedAt: z.string().datetime().optional() });
export const takeSchema = z
  .object({
    ...payer,
    takes: z
      .array(askSchema.refine(inOrder, 'it ends before it begins').refine(isPartOfIt, 'more beside it than it is'))
      .min(1)
      .max(MOST_AT_ONCE),
  })
  .strict()
  .refine(({ takes }) => noTwice(takes), 'the same payment twice');
export type Take = z.infer<typeof takeSchema>;

/**
 * Payments that were signed before their promises were kept here. Nothing about them is judged: they can leave the wallet whatever anybody thinks of
 * it. `last`: these were all of them, and from now on this part of the app takes every promise here first.
 */
export const carrySchema = z
  .object({
    rows: z
      .array(
        z
          .object({ ...payer, ...terms, signedAt: z.string().datetime() })
          .strict()
          .refine(inOrder, 'it ends before it begins')
          .refine(isPartOfIt, 'more beside it than it is'),
      )
      .max(MOST_CARRIED_AT_ONCE),
    last: z.boolean(),
  })
  .strict()
  .refine(({ rows }) => new Set(rows.map((one) => one.key)).size === rows.length, 'the same payment twice');
export type Carry = z.infer<typeof carrySchema>;

/**
 * - `later`: agreed to, and its time hasn't begun. Not subtracted yet.
 * - `taken`: agreed to, and in no block that we know. It can leave the wallet at any moment.
 * - `arrived`: in a block. The network could still take back its newest blocks.
 * - `final`: it moved, and nothing can change that.
 * - `released`: it will never move. `why` says how that is certain.
 */
export const promiseStateSchema = z.enum(['later', 'taken', 'arrived', 'final', 'released']);
/**
 * `stopped`: the token took its number for nothing. `ran_out`: its time is over for good. `let_go`: the savings service gave it up before anybody had it.
 * The network is still looked at, and should it move after all, it reads `arrived`.
 */
export const releasedWhySchema = z.enum(['stopped', 'ran_out', 'let_go']);

export const promiseSchema = z.object({
  room: roomSchema,
  ...payer,
  ...terms,
  amount: sumSchema,
  state: promiseStateSchema,
  why: releasedWhySchema.nullable(),
  /**
   * The transfer that the network shows for it: `<chain>:<transaction>:<number of its log>`. The same transfer in another list is the same payment.
   * `amount`: what really moved, which is one of the amounts that were signed under this number.
   */
  fact: z.object({ id: z.string().regex(/^\d+:0x[0-9a-f]{64}:\d+$/), at: secondSchema, amount: sumSchema }).nullable(),
  takenAt: z.string().datetime(),
});
export type MoneyPromise = z.infer<typeof promiseSchema>;

/** What a wallet has, and what of it is free. Null everywhere: the network can't be seen, so nobody knows. Never a zero in its place. */
/** What of the last 24 hours is left before anybody asks to move money: for words on a page. Only the question itself decides. */
export const dayLeftSchema = z.object({
  limited: z.boolean(),
  /** So much goes through, and not a cent more. Null: there is no limit. */
  left: sumSchema.nullable(),
  /** The whole limit, whatever of it is left. Left out: there is none. */
  limit: sumSchema.optional(),
  /** It is the one everybody begins with, and they have said nothing of their own. Left out: they set it, or an older service answers. */
  everybodys: z.boolean().optional(),
  /** When more fits again, the first one first, and how much more than before. */
  frees: z.array(z.object({ from: z.string().datetime(), amount: sumSchema })),
  /** Their owner stopped payments from the wallet, so none of `left` goes out of it. Left out: they didn’t. */
  off: z.boolean().optional(),
  /** How far they can raise the limit, which then counts a day after they ask, and the one that waits already. Left out: they can't. */
  raise: z.object({ to: sumSchema, next: z.object({ day: sumSchema.nullable(), from: z.string().datetime() }).nullable() }).optional(),
});
export const purseSchema = z.object({
  asOf: secondSchema.nullable(),
  has: sumSchema.nullable(),
  /** What can still leave the wallet now, and hasn't in what `has` says. */
  promised: sumSchema.nullable(),
  /** `has` less `promised`, and never below zero. */
  free: sumSchema.nullable(),
  /** What will go on a later day, the next one first. None of it is in `promised`. */
  later: z.array(z.object({ from: secondSchema, amount: sumSchema, what: whatSchema })),
  /** What the limit of 24 hours lets go now, whatever the wallet has. Known also where the network isn't. */
  day: dayLeftSchema,
  /**
   * Of the payment numbers that were asked about: those that need nothing kept free any more. Each has left or can't leave any more, or it is in `promised`.
   * Left out: none was asked about, or nobody can say right now.
   */
  settled: z.array(nonceSchema).optional(),
});
export type Purse = z.infer<typeof purseSchema>;

/** Something that a wallet is about to sign, and that pays somebody or lets them fetch: a transaction with its own number, an order to the exchange to pay
 * out, or a signature that others hand in. */
/** Which coin, on which network. Two that are both dollars are two coins: what became of a number of the one says nothing about the other. */
const coinSchema = z.object({ chainId: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), token: walletSchema }).strict();
export type Coin = z.infer<typeof coinSchema>;
const numberSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
/** A payment that others hand in (EIP-3009). Under its number the token takes one from this wallet, once and between these two seconds. */
const signatureSchema = z
  .object({
    from: z.literal('signature'),
    coin: coinSchema,
    wallet: walletSchema,
    nonce: nonceSchema,
    to: walletSchema,
    amount: payAmountSchema,
    validFrom: secondSchema.nullable(),
    diesAt: secondSchema,
    /**
     * It goes into this person's own protected account, as whoever keeps the wallets has looked up. So this payment counts for no limit, also where a part of
     * the app promises it: no more than this amount, to this address and no longer. Whatever else is signed under its number counts.
     */
    staysTheirs: z.literal(true).optional(),
    /**
     * It is their yes to a payment that somebody else signs with a card of theirs, and `nonce` is that payment's number. The token knows nothing of it, so
     * whatever goes under the same number of their own wallet doesn't end it.
     */
    yes: z.literal(true).optional(),
  })
  .strict()
  .refine(inOrder, 'it ends before it begins');
export type SignedPayment = z.infer<typeof signatureSchema>;
export const leavesSchema = z
  .object({
    userId: userSchema,
    send: z
      .object({
        from: z.literal('wallet'),
        /** Null: it is no dollars, so nothing of it is counted. */
        coin: coinSchema.nullable(),
        wallet: walletSchema,
        /** Its number among the wallet's own. */
        nonce: numberSchema,
        to: walletSchema,
        /** In dollars. Null: it is another coin. */
        amount: payAmountSchema.nullable(),
      })
      .strict()
      .refine(({ coin, amount }) => (coin === null) === (amount === null), 'dollars have an amount and a coin, and nothing else has either')
      .or(
        z
          .object({
            from: z.literal('trading'),
            wallet: walletSchema,
            /** The exchange takes it only once. */
            nonce: numberSchema,
            to: walletSchema,
            amount: payAmountSchema.nullable(),
            /** From when until when the exchange would take it. Each has its own rule, so whoever knows which one it is says it. */
            validFrom: secondSchema.nullable(),
            diesAt: secondSchema,
          })
          .strict()
          .refine(inOrder, 'it ends before it begins'),
      )
      .or(signatureSchema)
      .nullable(),
  })
  .strict();
export type Leaves = z.infer<typeof leavesSchema>;
/** Money that somebody paid and that goes back to them. Said before the wallet signs it, so that no limit on what they pay stands in its way. */
export const givesBackSchema = z
  .object({
    ...payer,
    /** The number that the wallet will sign it with. */
    nonce: nonceSchema,
    to: walletSchema,
    amount: payAmountSchema,
    diesAt: secondSchema,
    /**
     * The payment that brought it: who signed it, and with which number. The network says what it brought. `block`: where the shop saw it, so that nobody
     * searches for months. Nothing is believed because of it.
     */
    came: z.object({ from: walletSchema, nonce: nonceSchema, block: z.number().int().nonnegative().optional() }).strict(),
  })
  .strict();
export type GivesBack = z.infer<typeof givesBackSchema>;
/** Dollars that a contract of ours sent back to the wallet that had paid into it. */
export const cameBackSchema = z
  .object({
    ...payer,
    /** The promise they were paid with. */
    key: keySchema,
    /** Every transaction that brought something of it back, the earlier ones too. Only the network says how much. */
    transactions: z
      .array(z.string().regex(/^0x[0-9a-f]{64}$/))
      .min(1)
      .max(50),
    /** It went straight to a partner and not into a contract, so no contract says what came back. Only a transfer of all of it to that wallet counts then. */
    straight: z.literal(true).optional(),
    /** Of one that went straight: these brought a part back each, and exactly so much. Together never more than was paid. */
    parts: z
      .array(z.object({ transaction: z.string().regex(/^0x[0-9a-f]{64}$/), amount: payAmountSchema }).strict())
      .max(50)
      .optional(),
  })
  .strict();
export type CameBack = z.infer<typeof cameBackSchema>;
/** Somebody wants to pay more with a card of theirs than it pays by itself. `key`: the same question always has the same one. */
export const cardAsksSchema = z.object({ userId: userSchema, key: keySchema, amount: payAmountSchema }).strict();
export type CardAsks = z.infer<typeof cardAsksSchema>;

/** A transfer that the network shows: `<chain>:<transaction>:<number of its log>`. In every other list the same one is the same payment. */
const transferSchema = promiseSchema.shape.fact.unwrap();
/** What somebody paid out of their wallet, for themselves to read. */
export const receiptSchema = z.object({
  /** The same payment always has the same one. */
  id: z.string().max(240),
  ...promiseSchema.omit({ userId: true, key: true, toUser: true, refunds: true }).shape,
  /** What came back of it so far, and the transfers that brought it. */
  refunded: sumSchema,
  refundedBy: z.array(transferSchema),
  /** It gives something back itself. */
  isRefund: z.boolean(),
});
export type Receipt = z.infer<typeof receiptSchema>;

/** What somebody has said about everything that leaves their wallet by the app. */
export const wardSchema = z.object({
  /** Nothing new is agreed to. */
  off: z.boolean(),
  offSince: z.string().datetime().nullable(),
  /** The most that may leave in 24 hours: theirs or the app's, whichever is lower. What gives money back isn't counted. Null: there is none. */
  day: sumSchema.nullable(),
  /** What everybody has who has said nothing. Left out: an older service, and then it is `most`. */
  start: sumSchema.nullable().optional(),
  /** The app's own, which nobody gets above. */
  most: sumSchema.nullable(),
  /** What went in the last 24 hours together with what can still go beside it: what `left` is short of the limit by. */
  used: sumSchema,
  /** So much can still be agreed to now, and not a cent more. What is agreed to for tonight is kept free. Null: there is no limit. */
  left: sumSchema.nullable(),
  /** When more fits again, the first one first, and how much more than before. */
  frees: dayLeftSchema.shape.frees,
  /** A higher one, or none at all, that was asked for and doesn't hold yet. A freeze ends it. */
  next: z.object({ day: sumSchema.nullable(), from: z.string().datetime() }).nullable(),
});
export type Ward = z.infer<typeof wardSchema>;
/** Something that leaves somebody's Spending. The limit is in dollars, so another currency has to be refused, and never counted as if it were one. */
export const elsewhereSchema = z
  .object({ userId: userSchema, key: z.string().min(1).max(200).regex(ONE_LINE), asset: z.literal('USDC'), amount: payAmountSchema })
  .strict();
export type Left = z.infer<typeof elsewhereSchema>;
/** What the wallet signed for others to hand in, and no part of the app promised as it was signed. So nobody can say what it is for. */
export const signedAloneSchema = z.object({
  id: z.string().min(1),
  wallet: walletSchema,
  to: walletSchema,
  /** The highest that can go with it. */
  amount: payAmountSchema,
  /** It can go from then on. Null: at once. */
  validFrom: secondSchema.nullable(),
  /** From then on it can't go any more. */
  diesAt: secondSchema,
  signedAt: z.string().datetime(),
});
export type SignedAlone = z.infer<typeof signedAloneSchema>;
/** What the wallet was let send by itself, and nobody has seen yet. It can have been refused on its way: only what the wallet sends next shows that. */
export const sendingSchema = z.object({
  id: z.string().min(1),
  wallet: walletSchema,
  /** Null: it was asked for before this was written down. */
  to: walletSchema.nullable(),
  amount: payAmountSchema,
  askedAt: z.string().datetime(),
});
export type Sending = z.infer<typeof sendingSchema>;
export const openSchema = z.object({
  ward: wardSchema,
  /** Everything promised that can still leave the wallet, today or on a later day, or that the network could still take back. */
  open: z.array(receiptSchema),
  /** Everything else that can. Left out by a service from before it could say this. */
  signed: z.array(signedAloneSchema).default([]),
  sending: z.array(sendingSchema).default([]),
});
export type OpenPayments = z.infer<typeof openSchema>;
export const receiptsSchema = z.object({
  receipts: z.array(receiptSchema),
  /** Asks for the ones before these. Null: there are none. */
  next: z.string().nullable(),
});
export type Receipts = z.infer<typeof receiptsSchema>;

/** A transaction by its own name. The lists that read a network don't say which number a transfer has in it. */
export const transactionSchema = z.string().regex(/^0x[0-9a-f]{64}$/);
export const forSchema = z.object({
  /** The payments of theirs that it carried. */
  paid: z.array(receiptSchema),
  /** The payments of theirs that it gave back, or a part of them: `refundedBy` says how much. */
  refundOf: z.array(receiptSchema),
});
/** What one transaction was for, for whoever paid. Both empty: no payment of theirs in this app was in it. */
export type WhatFor = z.infer<typeof forSchema>;
