import { z } from 'zod';
import { deliveryErrorCodeSchema, noteCodeSchema, problemCodeSchema } from './codes.js';

/** A USDC amount we take in a setting: a decimal string with at most the token's 6 decimals. Never a JavaScript number. */
export const usdcAmountSchema = z
  .string()
  .regex(/^(0|[1-9]\d{0,11})(\.\d{1,6})?$/, 'Write the amount as a plain number with a point and at most 6 decimals, like 1000.50.');
/** An amount we report. Wider than what may be asked for, so that nothing already stored can make an answer fail. */
const amountOutSchema = z.string().regex(/^(0|[1-9]\d{0,19})(\.\d{1,18})?$/);
export const addressSchema = z
  .string()
  .regex(/^0x[0-9a-fA-F]{40}$/, 'This is not a wallet address. It starts with 0x and has 40 more characters.');
export const hexSchema = z
  .string()
  .regex(/^0x([0-9a-fA-F]{2})+$/)
  .max(16_386);
export const codeSchema = z.string().regex(/^[A-Za-z0-9_-]{6,40}$/);
const idSchema = z.string().regex(/^[0-9a-f-]{36}$/);
const instantSchema = z.string().min(20).max(30);
const labelSchema = z.string().min(1).max(200);

export const fields = { id: idSchema, instant: instantSchema, label: labelSchema, amountOut: amountOutSchema };

/**
 * `draft`: a list that can still be fixed. `awaiting_approval`: fixed, somebody has to sign. `approved`: everybody signed, not sent yet;
 * `note` says why when it takes long. `sending`: our transaction is on its way. `seen`: the chain has it, not deep enough yet.
 * `paid`: counted. `expired`: the approval ended before it was paid; it can be asked for again. `withdrawn`: we will not send it, but a
 * signature that was given is still alive until it ends. `closed`: nothing can ever pay it.
 */
export const payoutStateSchema = z.enum([
  'draft',
  'awaiting_approval',
  'approved',
  'sending',
  'seen',
  'paid',
  'expired',
  'withdrawn',
  'closed',
]);
export type PayoutState = z.infer<typeof payoutStateSchema>;
/** For programs. `paid` and `never` say so only when nothing can change it any more, about 15 minutes after the last thing that happened: after `never`, and only then, the same people can safely go into a new payout. */
export const outcomeSchema = z.enum(['open', 'paid', 'never']);
export type Outcome = z.infer<typeof outcomeSchema>;

/**
 * `refused`: USDC refused the address, and the network can still change that: the person may be paid after all, so nobody pays them again
 * yet. `returned`: the same, and certain.
 */
export const lineStateSchema = z.enum(['listed', 'waiting', 'sending', 'seen', 'paid', 'refused', 'returned', 'not_paid']);
export type LineState = z.infer<typeof lineStateSchema>;

/** One line of a list, as text. What is wrong with it comes back as a problem with its line number, never as a refused request. */
export const lineInputSchema = z.object({
  address: z.string().max(200),
  amount: z.string().max(200),
  name: z.string().max(200).optional(),
  /** The firm's own number for this one payment. While it is paid or under way, no other payout of the firm can carry it. */
  reference: z.string().max(200).optional(),
});
export type LineInput = z.infer<typeof lineInputSchema>;
/**
 * Exactly one of the two. The first row of a `csv` names the columns, `address` and `amount` at least. A program sends `lines`: nothing in
 * them can be taken for something else.
 */
export const listInputSchema = z.object({
  csv: z.string().min(1, 'The list is empty.').max(400_000, 'The list is too long: at most 400,000 characters.').optional(),
  lines: z.array(lineInputSchema).min(1).max(5_000).optional(),
});
export type ListInput = z.infer<typeof listInputSchema>;

export const problemSchema = z.object({
  /** The `line` of the person it is about. Null when it is about the whole list. */
  line: z.number().int().positive().nullable(),
  /** An error has to be fixed. A warning has to be accepted by a person. */
  level: z.enum(['error', 'warning']),
  code: problemCodeSchema,
  message: z.string(),
  /**
   * The payout that pays this address the same amount already, or that is for the same thing by its title, whatever the amount. `amount` is what
   * this address gets from it. Null as `paidAt`: it is not paid yet and still can be. Whoever asks for approval of a list with such a line says
   * what the new payment is for: see `payAgainFor`. Lists that were checked before 27 December 2026 have no `amount`.
   */
  earlier: z.object({ title: labelSchema, amount: amountOutSchema.optional(), paidAt: instantSchema.nullable() }).optional(),
});
export type Problem = z.infer<typeof problemSchema>;

/** What a wallet signs (EIP-712), in the shape `eth_signTypedData_v4` takes. */
export const typedDataSchema = z.object({
  domain: z.object({
    name: z.string().optional(),
    version: z.string().optional(),
    chainId: z.number().int(),
    verifyingContract: addressSchema,
  }),
  types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
  primaryType: z.string(),
  message: z.record(z.string(), z.string()),
});
export type TypedData = z.infer<typeof typedDataSchema>;

export const transactionSchema = z.object({ hash: hexSchema, url: z.string(), block: z.string().nullable() });
/** In ETH. `estimated` until the payout is on the chain. */
export const networkCostSchema = z.object({ eth: amountOutSchema, gas: z.string(), estimated: z.boolean() });

export const firmSchema = z.object({
  id: idSchema,
  name: labelSchema,
  wallet: addressSchema,
  /** `safe`: the owners of the Safe approve, as many as the Safe itself asks for. */
  walletKind: z.enum(['key', 'safe']),
  /** Must sign every payout as well. Only for a plain wallet. */
  secondApprover: addressSchema.nullable(),
  maxPerPerson: amountOutSchema.nullable(),
  maxPerPayout: amountOutSchema.nullable(),
});
export type Firm = z.infer<typeof firmSchema>;

export const approverSchema = z.object({
  address: addressSchema,
  role: z.enum(['firm', 'second', 'owner']),
  approvedAt: instantSchema.nullable(),
});

export const lineSchema = z.object({
  /** Of `lines` the first is 1. In a `csv` it is the row as a spreadsheet counts, with the heading and empty rows. */
  line: z.number().int().positive(),
  name: z.string().nullable(),
  reference: z.string().nullable(),
  /** As written in the list, so a mistake can be found. */
  address: z.string(),
  amount: z.string(),
  /** This firm never paid this address before. */
  newAddress: z.boolean(),
  /**
   * What this firm paid this address in the last seven days, in other payouts: the sum, and the newest one's title and time. It is no warning
   * by itself; when everybody of a list has one, each gets a problem with an `earlier`. Null when there is nothing, once this payout is paid, and
   * for a key that only prepares.
   */
  lately: z.object({ amount: amountOutSchema, payouts: z.number().int().positive(), title: labelSchema, paidAt: instantSchema }).nullable(),
  state: lineStateSchema,
  /** The person's own page. Null until approval was asked for. */
  receiptUrl: z.string().nullable(),
});
export type Line = z.infer<typeof lineSchema>;

export const payoutSummarySchema = z.object({
  id: idSchema,
  title: labelSchema,
  /** The payout these people came back from. */
  retryOf: idSchema.nullable(),
  state: payoutStateSchema,
  outcome: outcomeSchema,
  /** Nothing can change it any more. A payout is `paid` some seconds after it was sent, and final about 15 minutes later. */
  final: z.boolean(),
  /** Goes up by one with every changed list. */
  version: z.number().int().positive(),
  createdAt: instantSchema,
  people: z.number().int().nonnegative(),
  /** Null while a line has an error. */
  total: amountOutSchema.nullable(),
  /** The fingerprint of the addresses and amounts. The approval signature contains it. Null while a line has an error. */
  listHash: hexSchema.nullable(),
  errors: z.number().int().nonnegative(),
  warnings: z.number().int().nonnegative(),
  /** What has to happen before this payout goes on: a name for programs, and our sentence for it. Both or neither. */
  noteCode: noteCodeSchema.nullable(),
  note: z.string().nullable(),
  /** The page for the approvers. Null until approval was asked for. */
  approveUrl: z.string().nullable(),
  transaction: transactionSchema.nullable(),
  /** What the chain shows, also before it counts: see `state` and `final`. `version` is the list that was paid. */
  result: z
    .object({
      version: z.number().int().positive(),
      paidPeople: z.number().int(),
      paid: amountOutSchema,
      returnedPeople: z.number().int(),
      returned: amountOutSchema,
    })
    .nullable(),
});
export type PayoutSummary = z.infer<typeof payoutSummarySchema>;

export const payoutSchema = payoutSummarySchema.extend({
  problems: z.array(problemSchema),
  approval: z
    .object({
      expiresAt: instantSchema,
      /** The token's nonce for this payout: a hash of the list, the payout, the second approver and the end time. */
      authorization: hexSchema,
      needed: z.number().int().positive(),
      approvers: z.array(approverSchema),
    })
    .nullable(),
  networkCost: networkCostSchema.nullable(),
  /** What people are paid for who were already paid for the same thing or got the same amount before, in the firm's own words: "January 2027". Null when nobody is. */
  paysAgainFor: z.string().nullable(),
  /** The payout that people who came back from this one went into. */
  retriedBy: idSchema.nullable(),
  lines: z.array(lineSchema),
});
export type Payout = z.infer<typeof payoutSchema>;

/** A payout that pays people again who came back from an earlier one: what became of it and of each person, and nothing about approvals. */
export const retrySchema = payoutSummarySchema.omit({ approveUrl: true }).extend({
  /** The payout these people came back from. */
  retryOf: idSchema,
  lines: z.array(lineSchema.omit({ receiptUrl: true, newAddress: true, lately: true })),
});
export type Retry = z.infer<typeof retrySchema>;

/** What a wallet needs to know a network it has never heard of. `rpcUrl` is a public node, for the wallet and not for us. */
export const networkSchema = z.object({
  chainId: z.number().int(),
  name: z.string(),
  rpcUrl: z.string(),
  explorerUrl: z.string(),
  /** A network of our own on one machine, where everybody gets money that isn't real and a wallet made in the page is enough. */
  practice: z.boolean(),
});

/** What an approver sees. */
export const approvalSchema = z.object({
  payout: payoutSchema.omit({ approveUrl: true, retryOf: true, retriedBy: true }),
  firm: firmSchema.pick({ name: true, wallet: true, walletKind: true }),
  network: networkSchema.extend({ token: addressSchema, contract: addressSchema }),
  /** With the list, all that goes into `authorization`. Anybody can compute it again with `npm run fingerprint`. */
  terms: z.object({ payout: hexSchema, secondApprover: addressSchema.nullable(), validBefore: z.string() }).nullable(),
  /** What the firm's wallet holds now. Null when the network did not answer. */
  walletHolds: amountOutSchema.nullable(),
  /**
   * Who of this list is also in a payout that was asked for after this one, and is paid or still can be. The firm read that as a warning of the
   * newer payout, so it is not among the `problems` here. Empty when nothing can be signed any more.
   */
  newer: z.array(z.object({ line: z.number().int().positive(), message: z.string() })),
  /** What each approver's wallet has to sign. Empty when nothing can be signed any more. */
  toSign: z.array(z.object({ address: addressSchema, typedData: typedDataSchema })),
});
export type Approval = z.infer<typeof approvalSchema>;

/** What one person sees: only their own line. */
export const receiptSchema = z.object({
  firm: labelSchema,
  title: labelSchema,
  name: z.string().nullable(),
  reference: z.string().nullable(),
  address: addressSchema,
  amount: amountOutSchema,
  /** `replaced`: the firm changed the list after this link was made. `withdrawn`: it withdrew the payout, and an approval may still be alive. */
  state: z.enum([...lineStateSchema.options, 'replaced', 'withdrawn']),
  /** Nothing can change it any more. */
  final: z.boolean(),
  /**
   * Where the network's own records show this one payment. Not the transaction: that one holds everybody who was paid with this person. Null as
   * long as there is no payment.
   */
  proofUrl: z.string().nullable(),
  paidAt: instantSchema.nullable(),
  network: z.string(),
  practice: z.boolean(),
});
export type Receipt = z.infer<typeof receiptSchema>;

export const statementSchema = z.object({
  payoutId: idSchema,
  title: labelSchema,
  firm: firmSchema.pick({ name: true, wallet: true }),
  version: z.number().int().positive(),
  state: z.enum(['seen', 'paid']),
  final: z.boolean(),
  transaction: transactionSchema,
  paidAt: instantSchema,
  /** `taken` = `paid` + `returned`. What the firm's wallet is poorer by is `paid`. */
  taken: amountOutSchema,
  paid: amountOutSchema,
  returned: amountOutSchema,
  networkCost: networkCostSchema,
  networkCostPaidBy: addressSchema,
  /** `logIndex` is where on the chain this line is recorded: the token's transfer, or the contract's note that it came back. */
  lines: z.array(
    lineSchema.omit({ receiptUrl: true, newAddress: true, lately: true }).extend({ logIndex: z.number().int().nonnegative() }),
  ),
  /** The token's own transfers, read from the chain again for this answer and compared with every line above. */
  check: z.object({
    /** Null: we cannot prove now that the block it was read from belongs to the chain, or the contract has not said that it paid. Then it says nothing about the payout: ask again. */
    matches: z.boolean().nullable(),
    differences: z.array(z.string()),
    transfersRead: z.number().int(),
  }),
});
export type Statement = z.infer<typeof statementSchema>;

export const configSchema = z.object({
  chainId: z.number().int(),
  network: z.string(),
  rpcUrl: z.string(),
  explorerUrl: z.string(),
  practice: z.boolean(),
  /** The USDC that isn't real which a firm is given in practice. Null outside it. */
  practicePurse: amountOutSchema.nullable(),
  token: addressSchema,
  contract: addressSchema,
  maxPeople: z.number().int(),
  maxPerPerson: amountOutSchema,
  maxPerPayout: amountOutSchema,
  /** From this much on two people have to approve a payout. Null: each firm decides that for itself. */
  twoApproversFrom: amountOutSchema.nullable(),
  /** Whether only somebody who is signed in at INTAFACED can open a new desk. Whoever has one signs in with the wallet as ever. */
  accountsOnly: z.boolean(),
  appUrl: z.string().nullable(),
  /** How old a payout's block must be before we say "paid". Final is later: see `final` on the payout. */
  paidAfterSeconds: z.number().int(),
  /** `off`: the firm submits its payouts itself. `account_shared`: another program has used our account, and we send nothing until a person has looked. */
  relayer: z.enum(['on', 'off', 'out_of_gas', 'limit_reached', 'account_shared']),
});

export const keySchema = z.object({
  id: idSchema,
  scope: z.enum(['session', 'full', 'prepare']),
  /** The last four characters of the key. */
  ending: z.string(),
  createdAt: instantSchema,
  expiresAt: instantSchema,
  /** The key that asked. */
  own: z.boolean(),
});
export type KeyInfo = z.infer<typeof keySchema>;
export const webhookSchema = z.object({
  id: idSchema,
  url: z.string(),
  /** The wallet whose sign-in it goes back to. It stays when that owner leaves the Safe, until somebody removes it. */
  madeBy: addressSchema,
  createdAt: instantSchema,
});

export const webhookEventTypeSchema = z.enum([
  'payout.approved',
  'payout.paid',
  'payout.final',
  'payout.expired',
  'payout.closed',
  'payout.reopened',
]);
/**
 * `paid`: deep enough to say so. `final`: nothing can take it back any more. `reopened`: the chain dropped a payout that was reported as
 * paid and not final yet. It is sent again, or it stands in another block already, and `paid` comes again.
 */
export type WebhookEventType = z.infer<typeof webhookEventTypeSchema>;
/**
 * What an event says about a payout: what happened, and to which one. Nothing in it opens a page of ours, so whoever reads it gets no list and
 * no person. For more, ask with a key. The transaction is public on the network.
 */
export const webhookPayoutSchema = payoutSummarySchema.omit({ approveUrl: true, retryOf: true });
export type WebhookPayout = z.infer<typeof webhookPayoutSchema>;

export const deliverySchema = z.object({
  id: idSchema,
  eventId: z.string(),
  type: webhookEventTypeSchema,
  url: z.string(),
  /** The wallet whose sign-in this webhook goes back to. */
  madeBy: addressSchema,
  /** `dropped`: the address was removed before it was delivered. */
  state: z.enum(['pending', 'delivered', 'failed', 'dropped']),
  tries: z.number().int().nonnegative(),
  lastStatus: z.number().int().nullable(),
  /** Null when it was delivered, or not tried yet. `lastError` says the same in words. */
  lastErrorCode: deliveryErrorCodeSchema.nullable(),
  lastError: z.string().nullable(),
  createdAt: instantSchema,
});
export type Delivery = z.infer<typeof deliverySchema>;
