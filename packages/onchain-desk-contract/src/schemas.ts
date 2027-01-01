import { z } from 'zod';

export const addressSchema = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
export const hexSchema = z
  .string()
  .regex(/^0x([0-9a-fA-F]{2})*$/)
  .max(32_770);
export const hashSchema = z.string().regex(/^0x[0-9a-fA-F]{64}$/);
/** CoW's order number: the order's hash, its owner and the second it ends. */
export const orderUidSchema = z.string().regex(/^0x[0-9a-fA-F]{112}$/);
/** Whole tokens as a decimal string. Never a JavaScript number. */
export const amountSchema = z.string().regex(/^(0|[1-9]\d{0,19})(\.\d{1,18})?$/, 'an amount is a decimal string, for example 12.5');
/**
 * An amount read from the chain. Anybody can make an order there with the largest number there is, and that must not break an answer.
 */
export const chainAmountSchema = z.string().regex(/^(0|[1-9]\d{0,77})(\.\d{1,18})?$/);
/** The token's smallest units, as the contracts count them. */
export const unitsSchema = z.string().regex(/^(0|[1-9]\d{0,77})$/);
const secondsSchema = z.number().int().min(0).max(4_294_967_295);
const bpsSchema = z.number().int().min(0).max(10_000);

export const tokenSchema = z.object({
  symbol: z.string(),
  address: addressSchema,
  decimals: z.number().int(),
  feed: addressSchema,
  /** How old its Chainlink price may be, in seconds. */
  maxPriceAge: z.number().int(),
});
export type TokenInfo = z.infer<typeof tokenSchema>;

/** What a wallet signs (EIP-712), in the shape `eth_signTypedData_v4` takes. */
export const typedDataSchema = z.object({
  domain: z.object({ name: z.string(), version: z.string(), chainId: z.number().int(), verifyingContract: addressSchema.optional() }),
  types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
  primaryType: z.string(),
  message: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string())])),
});
export type TypedData = z.infer<typeof typedDataSchema>;

/** One transaction for the customer's own wallet to send. We never send it. */
export const stepSchema = z.object({
  /** In plain words, for the page. */
  label: z.string(),
  to: addressSchema,
  data: hexSchema,
  value: z.literal('0'),
  /** To be asked of the network just before sending. With any other answer the step is out of date and must not be sent. */
  onlyIf: z.object({ to: addressSchema, data: hexSchema, result: hexSchema }).nullable(),
});
export type Step = z.infer<typeof stepSchema>;

/** A CoW order exactly as it is signed. */
export const cowOrderSchema = z.object({
  sellToken: addressSchema,
  buyToken: addressSchema,
  receiver: addressSchema,
  sellAmount: unitsSchema,
  buyAmount: unitsSchema,
  validTo: secondsSchema,
  appData: hashSchema,
  feeAmount: unitsSchema,
  kind: z.literal('sell'),
  partiallyFillable: z.literal(false),
  sellTokenBalance: z.literal('erc20'),
  buyTokenBalance: z.literal('erc20'),
});
export type CowOrderWire = z.infer<typeof cowOrderSchema>;

export const feeSchema = z.object({ bps: bpsSchema, recipient: addressSchema.nullable(), label: z.string() });

/** What to show before anybody signs: what the order gives away, what it brings at least, what it costs and when it ends. */
export const termsSchema = z.object({
  sellToken: addressSchema,
  buyToken: addressSchema,
  /** All of it together. A repeated order takes it part by part. */
  sells: chainAmountSchema,
  /** All of it together, after our fee and the network's cost of the trade. Below it nothing trades. */
  atLeast: chainAmountSchema,
  /** The last second at which any of it can trade. */
  endsAt: secondsSchema,
  /** Our fee, taken out of what the trade brings. `atLeast` is what is left after it. */
  feeBps: bpsSchema,
  /** So many transactions the wallet sends itself, each for a network fee that it pays in ETH. A signature costs nothing. */
  transactions: z.number().int().min(0),
  /** Always false: a price can jump over what was agreed, a network can stand still, and then an order does not trade. */
  guaranteed: z.literal(false),
});
export type OrderTerms = z.infer<typeof termsSchema>;

export const deskSchema = z.object({
  chainId: z.number().int(),
  testnet: z.literal(true),
  fee: feeSchema,
  tokens: z.array(tokenSchema),
  contracts: z.object({
    settlement: addressSchema,
    vaultRelayer: addressSchema,
    composable: addressSchema,
    poller: addressSchema,
    accounts: addressSchema,
    /** Ours. Null where it doesn't stand yet: then no such order can be made. */
    stopOrder: addressSchema.nullable(),
    repeatOrder: addressSchema.nullable(),
  }),
  limits: z.object({
    /** A swap or limit order this far below the Chainlink value is refused. */
    maxOffMarketBps: bpsSchema,
    maxToleranceBps: bpsSchema.nullable(),
    maxOpenForSeconds: z.number().int().nullable(),
    maxParts: z.number().int(),
  }),
  head: z.object({ block: z.string(), time: secondsSchema }).nullable(),
  /** Up to this block fills and changes are counted. */
  countedTo: z.string().nullable(),
  relay: z.enum(['on', 'off']),
  /** A network of ours for practice, with solvers of ours at the market's prices. Null: a public test network. */
  practice: z.object({ gives: z.array(z.object({ symbol: z.string(), amount: amountSchema })) }).nullable(),
});
export type DeskView = z.infer<typeof deskSchema>;

export const quoteSchema = z.object({
  sellToken: addressSchema,
  buyToken: addressSchema,
  sellAmount: amountSchema,
  /** What the customer can expect after the network's cost and every fee. */
  expected: amountSchema,
  /** The least they get with the slippage they chose. Below it nothing trades. */
  atLeast: amountSchema,
  networkCost: amountSchema,
  ourFee: amountSchema,
  /** What Chainlink says the sold amount is worth in the bought token. */
  marketValue: amountSchema,
  belowMarketBps: z.number().int(),
  expiresAt: z.string(),
});

export type QuoteView = z.infer<typeof quoteSchema>;

export const orderKindSchema = z.enum(['swap', 'limit']);
export const orderStateSchema = z.enum(['stored', 'open', 'cancelling', 'filled', 'cancelled', 'expired', 'refused']);
export type OrderState = z.infer<typeof orderStateSchema>;

export const fillSchema = z.object({
  sold: chainAmountSchema,
  bought: chainAmountSchema,
  transaction: hashSchema,
  block: z.string(),
  /** The trade is in a final block. Until then the network can still take it back, and the order would be open again. */
  settled: z.boolean(),
});

export const orderSchema = z.object({
  uid: orderUidSchema,
  kind: orderKindSchema,
  wallet: addressSchema,
  sellToken: addressSchema,
  buyToken: addressSchema,
  sellAmount: chainAmountSchema,
  atLeast: chainAmountSchema,
  validTo: secondsSchema,
  state: orderStateSchema,
  /** Why it is refused, or what we are waiting for. */
  note: z.string().nullable(),
  fill: fillSchema.nullable(),
  /**
   * CoW refused it or was told to drop it, but whoever has it already could still fill it: its signature is all it takes. So what it sells counts as
   * needed until its time is over. Only a transaction rules it out before that.
   */
  mayStillTrade: z.boolean(),
  /**
   * Its state is there for good: a trade, a cancelling on the chain or the end of its time stands in a final block. False while it can still trade,
   * and for some minutes after that: until then the network can take it back, and the order is open again. Only with this is an order over.
   */
  settled: z.boolean(),
  createdAt: z.string(),
});
export type OrderView = z.infer<typeof orderSchema>;

/**
 * What became of an order whose answer never came. Its key is its own number, which the draft names before anything is sent: `uid` for a signed
 * order, `planId` for one that the wallet's transactions start.
 */
export const outcomeSchema = z.object({
  key: hexSchema,
  /**
   * `placed`: it is there, and a second try makes no second one. `not_placed`: it never came, or was refused and its time is over. Sending the
   * same one again is safe. `not_certain`: it is on its way, or nobody can say yet. Ask again, and until then offer nothing that would send another one.
   */
  outcome: z.enum(['placed', 'not_placed', 'not_certain']),
  /** The signed order, as far as we have it. */
  order: orderSchema.nullable(),
});
export type OutcomeView = z.infer<typeof outcomeSchema>;

export const planKindSchema = z.enum(['repeat', 'stop']);
/** `cancelled`: its owner made it impossible on the chain, and we saw no trade of it before that. */
export const partStateSchema = z.enum(['upcoming', 'open', 'filled', 'missed', 'cancelled']);
export const partSchema = z.object({
  number: z.number().int(),
  from: secondsSchema,
  to: secondsSchema,
  state: partStateSchema,
  /** The money of this part has left the wallet: for the trade, or into the customer's order account. */
  funded: z.boolean(),
  /** Null for a filled part while its trade is still being counted. */
  fill: fillSchema.nullable(),
});
export type PartView = z.infer<typeof partSchema>;

/** `settling`: all of it traded or is over, but a trade is not in a final block yet. The network can still take that back. */
export const planStateSchema = z.enum(['active', 'settling', 'stopped', 'finished']);
export const planSchema = z.object({
  id: hashSchema,
  /** Under this number CoW's contract fetches its money from the wallet. Null: it fetches nothing for it. */
  schedule: hashSchema.nullable(),
  /**
   * All that the order account agreed to. The number is the hash of it, so whoever reads the order can prove every term of it without us. While an earlier
   * version of the service answers it is missing, and then nothing is signed that goes by this order.
   */
  params: z.object({ handler: addressSchema, salt: hashSchema, staticInput: hexSchema }).optional(),
  kind: planKindSchema,
  wallet: addressSchema,
  account: addressSchema,
  sellToken: addressSchema,
  buyToken: addressSchema,
  sellPerPart: chainAmountSchema,
  /** Repeated: how far below the Chainlink price a part may trade. */
  toleranceBps: bpsSchema.nullable(),
  /** Stop: the price in bought tokens for one sold token at which it wakes up. */
  trigger: chainAmountSchema.nullable(),
  /** The least a part, or the stop, may bring, whatever Chainlink says. */
  atLeast: chainAmountSchema.nullable(),
  /** The last second at which any of it can trade. */
  endsAt: secondsSchema,
  /** The fee this order carries. It cannot be changed afterwards. Null if the order was made without us. */
  feeBps: bpsSchema.nullable(),
  /** What it can still take out of the wallet, and out of the order account with that. Whoever ends another order leaves so much allowed for this one. */
  stillTakes: chainAmountSchema,
  stillUses: chainAmountSchema,
  state: planStateSchema,
  /** As with a signed order: it is over or stopped for good, and nothing the network does wakes it. Only with this is it over. */
  settled: z.boolean(),
  /** The order account still agrees to it, so it can be ended for good. */
  canStop: z.boolean(),
  partsInAll: z.number().int(),
  partsFilled: z.number().int(),
  /** Of a long order only the latest and the next ones. */
  parts: z.array(partSchema),
  note: z.string().nullable(),
  transaction: hashSchema,
});
export type PlanView = z.infer<typeof planSchema>;

/** An order in the customer's order account that this desk could not have made. What it does is not known here. */
export const elsewhereSchema = z.object({
  /** Its number at CoW's contract. It is stopped like any other. */
  id: hashSchema,
  /** The contract that holds its rule. Null: many orders at once, agreed to with one number. */
  handler: addressSchema.nullable(),
  transaction: hashSchema.nullable(),
});
export type ElsewhereView = z.infer<typeof elsewhereSchema>;

const approvalSchema = z.enum(['right', 'short', 'low', 'high', 'shared', 'unknown']);

/**
 * An order that somebody confirmed and that needs transactions of their own first. Kept from before the first of them until it is there, is put away or its
 * time is over, so whoever signs out in between finds it again. It is what they asked for and no signature, so nothing can be ordered with it.
 */
const oneBegun = z.object({
  /** The number it would have: that of a signed order, or that of a repeated one or a stop. */
  id: hexSchema,
  kind: z.enum(['swap', 'limit', 'repeat', 'stop']),
  sellToken: addressSchema,
  buyToken: addressSchema,
  /** Each time. */
  sellAmount: amountSchema,
  parts: z.number().int().min(1).max(1_000),
  /** Null: it doesn't repeat. */
  everySeconds: z.number().int().positive().nullable(),
  /** The price as it was typed, in dollars for one coin. Null: it waits for none. */
  price: amountSchema.nullable(),
  /** So long it was to wait. For a repeated one: from its first time to the end of its last. */
  validForSeconds: z.number().int().positive(),
  endsAt: secondsSchema,
});
export const beginSchema = oneBegun.extend({
  /** The one whose place it takes. That one is put away in the same step, and only one can take its place. */
  instead: hexSchema.optional(),
  /**
   * Whether the wallet is asked for the transaction that places it right after this answer. From then on it can go into the network at any time, so no other
   * one takes its place any more: neither a later answer nor time changes that. A repeated order or a stop always says it. `number`: the one in its wallet that
   * the transaction gets.
   */
  opens: z.boolean().optional(),
  number: z.number().int().nonnegative().optional(),
});
export const begunSchema = oneBegun.extend({
  /** Those that it took the place of, one after the other. Any of them may have been in front of a wallet when it was put away, and still arrive. */
  before: z.array(hexSchema).default([]),
  /** Its last transaction was put in front of a wallet, so only that page goes on with it. Everybody else can put it away, and it may arrive all the same. */
  open: z.boolean().default(false),
  beganAt: secondsSchema,
  /** It is in a block already and stands among the others in a moment. Null: nobody can say right now. */
  placed: z.boolean().nullable(),
});
export type BegunView = z.infer<typeof begunSchema>;

export const walletSchema = z.object({
  wallet: addressSchema,
  /** The customer's own order account. Only they control it. */
  account: addressSchema,
  accountExists: z.boolean(),
  /** The chain was counted up to this second. `late`: orders and trades after that may be missing. */
  asOf: secondsSchema,
  /**
   * The newest block up to which everything of this wallet is in this answer. It goes beyond the last one that was counted where nothing of this wallet is in
   * the blocks after that. The network may put another block in the place of one, so its hash says which one was looked at.
   */
  countedTo: z.number().int(),
  countedHash: hashSchema,
  late: z.boolean(),
  /** The network's own coin in the wallet, which pays for its transactions. Left out: it couldn't be read right now. */
  fuel: chainAmountSchema.optional(),
  /** Empty while we catch up after an absence: then only what we had read is shown. */
  balances: z.array(
    z.object({
      token: addressSchema,
      wallet: chainAmountSchema,
      /** Waiting in the order account. */
      account: chainAmountSchema,
      /** Whether that can come home. `order`: orders there can still trade all of it. `other_app`: one from elsewhere may. */
      home: z.enum(['nothing', 'free', 'order', 'other_app']),
      /** So much of it no order made here needs. The rest was fetched for one that can still trade. */
      free: chainAmountSchema,
      /** How much CoW may take for signed orders, and for repeated and stop orders. `needed` is what those that can still trade use. */
      allowedForOrders: chainAmountSchema,
      neededForOrders: chainAmountSchema,
      allowedForPlans: chainAmountSchema,
      neededForPlans: chainAmountSchema,
      /** How much CoW may take out of the order account, for what waits there and for what is still fetched into it. */
      allowedFromAccount: chainAmountSchema,
      neededFromAccount: chainAmountSchema,
      /**
       * Each approval against what the running orders need. `short`: it is just that, but the wallet holds less than they need together, so not all of
       * them can trade, and what comes in later is theirs. `high`: nothing uses the rest. `shared`: another app may need it. `unknown`:
       * there may be orders that we have not read yet, so nothing is advised.
       */
      orderApproval: approvalSchema,
      planApproval: approvalSchema,
      accountApproval: approvalSchema,
    }),
  ),
  orders: z.array(orderSchema),
  plans: z.array(planSchema),
  /** Confirmed, and neither here above nor put away. The newest first. */
  begun: z.array(begunSchema).default([]),
  /** Money in the order account counts as in use while there is one of these. */
  elsewhere: z.array(elsewhereSchema),
  /** Things to know about the order account that belong to no single order. */
  notes: z.array(z.string()),
  /** To be kept and used when this service is gone. */
  withoutUs: z.object({
    /** Ends every order that trades from the order account, those of other apps included, and takes the approvals away. */
    end: z.array(stepSchema),
    /** Brings one token home. The transaction's data is `before`, the amount as 32 bytes, and `after`. */
    home: z.array(z.object({ token: addressSchema, to: addressSchema, before: hexSchema, after: z.string().regex(/^[0-9a-f]*$/) })),
  }),
});
export type WalletView = z.infer<typeof walletSchema>;

/** One trade that an order of this wallet made. Its price has every cost in it: what CoW, its solvers and the order's own fee took is not in `bought`. */
export const tradeSchema = z.object({
  /** The order's own number. Orders made here trade in one go, so it is the trade's as well. */
  uid: orderUidSchema,
  sellToken: addressSchema,
  buyToken: addressSchema,
  sold: chainAmountSchema,
  bought: chainAmountSchema,
  /** The time of its block. Null: it is still being looked up. */
  at: secondsSchema.nullable(),
  transaction: hashSchema,
  block: z.string(),
  /** As in `fill`: until then the network can still take it back. */
  settled: z.boolean(),
});
export const tradesSchema = z.object({
  wallet: addressSchema,
  /** The newest first. */
  trades: z.array(tradeSchema),
  /** There are older ones that aren't here. */
  more: z.boolean(),
  /**
   * The test coins that our practice network put into this wallet, and when, each coin by itself. Null: it doesn't say right now. Left out: nobody
   * keeps what came into a wallet, as on a public network.
   */
  given: z
    .array(z.object({ symbol: z.string(), amount: amountSchema, at: secondsSchema }))
    .nullable()
    .optional(),
});
export type TradesView = z.infer<typeof tradesSchema>;

/**
 * What still buys or sells for a person without them, in one wallet of theirs. This service has no key, so only the wallet can end it, and nothing
 * may say "everything is off" before this does.
 */
export const actingWalletSchema = z.object({
  wallet: addressSchema,
  /** Everything up to the newest block was read. False: more may run than is named here, so nobody says that it is off. */
  known: z.boolean(),
  /** What `onchain_desk.acting.end` ends: repeated orders, and orders that buy at a price. */
  runs: z.array(z.object({ id: hashSchema, kind: planKindSchema })),
  /** What stays: `protects` is a stop that sells a coin when it falls, `waits` a swap or a limit order that the person signed for one price. */
  stays: z.array(z.object({ id: hexSchema, why: z.enum(['protects', 'waits']) })),
  /** Orders that another app made in the order account. Nobody here knows what they do, so they may trade. */
  elsewhere: z.array(hashSchema),
  /** What was ended stands in a final block. False for some minutes after an end: until then the network can take it back. */
  settled: z.boolean(),
});
export const actingSchema = z.object({
  /** Nothing `runs` and nothing from `elsewhere` is there in any wallet of this person's, and all of them were read. What `stays` may still trade. */
  isOff: z.boolean(),
  wallets: z.array(actingWalletSchema),
});
export type ActingView = z.infer<typeof actingSchema>;

/** The wallets that the signed-in person has proven to be theirs. Nobody else's are ever named. */
export const linkedSchema = z.object({ wallets: z.array(z.object({ wallet: addressSchema, provenAt: z.string() })) });
export type LinkedWallets = z.infer<typeof linkedSchema>;

export const fields = {
  seconds: secondsSchema,
  bps: bpsSchema,
  /** The block of the wallet's last transaction. We answer only once we have read that far. */
  after: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
};
