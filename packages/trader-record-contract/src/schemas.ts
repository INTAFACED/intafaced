import { z } from 'zod';
import { notAnAddress } from './address.js';

/** A whole address on Hyperliquid, 0x and 40 hex digits. */
export const addressSchema = z
  .string({ error: 'Paste an address first.' })
  .regex(/^0x[0-9a-fA-F]{40}$/, { error: (issue) => notAnAddress(String(issue.input)) });
/** An exact decimal, never a JavaScript number. */
export const decimalSchema = z.string().regex(/^-?\d+(\.\d+)?$/);
const NO_DATE = 'This is not a date we can use. Choose it from the calendar.';
export const instantSchema = z.string({ error: NO_DATE }).regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/, { error: NO_DATE });
const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const hash = z.string().regex(/^[0-9a-f]{64}$/);

export const fileFormatSchema = z.enum(['csv', 'pdf']);
export type FileFormat = z.infer<typeof fileFormatSchema>;

/**
 * `complete`: from the first deposit on. `complete_from`: from a date on, with an opening balance that a figure of the venue from back
 * then confirms. Only these two are signed. `not_confirmed`: nothing is seen to be wrong, but something could not be checked.
 * `no_match`: something is missing or does not add up.
 */
export const completenessSchema = z.enum(['complete', 'complete_from', 'not_confirmed', 'no_match']);

/** One check for each kind of figure in the file. A record is signed only when every one of them has `passed`. */
export const checkSchema = z.object({
  name: z.enum(['entries', 'trades', 'money', 'results', 'volume', 'fees', 'funding', 'transfers', 'start']),
  /** `no_evidence`: the venue gives nothing to check it against. That is never a pass. */
  outcome: z.enum(['passed', 'failed', 'no_evidence']),
  says: z.string(),
});
export type Check = z.infer<typeof checkSchema>;

export const problemSchema = z.object({
  /** Where it starts. Null when only the totals are known to differ. */
  at: instantSchema.nullable(),
  market: z.string().nullable(),
  expected: decimalSchema.nullable(),
  found: decimalSchema.nullable(),
  says: z.string(),
});

export const openingSchema = z.object({
  at: instantSchema,
  /** Without the open result of the positions below. */
  balances: z.array(z.object({ token: z.string(), amount: decimalSchema })),
  /** `cost`: what was paid for it (negative: received for a short). */
  positions: z.array(z.object({ market: z.string(), size: decimalSchema, cost: decimalSchema })),
});

/**
 * What changed the number of dollars or of coins. `paid_in` and `paid_out` are deposits, withdrawals and transfers; `bought` and `sold` the
 * coins themselves, `paid_for_coins` and `got_for_coins` what stood on the other side: USDC, or in an overview that is not signed also
 * another coin.
 */
export const accountLineSchema = z.enum([
  'paid_in',
  'paid_out',
  'to_vaults',
  'from_vaults',
  'to_staking',
  'from_staking',
  'given',
  'perps_closed',
  'funding',
  'perps_venue_fees',
  'perps_app_fees',
  'bought',
  'sold',
  'paid_for_coins',
  'got_for_coins',
  'coin_venue_fees',
  'coin_app_fees',
  'transfer_fees',
]);

/** One coin, or USDC: what was there, everything that changed it, what was there at the end. Nothing is ever turned into dollars. */
export const accountSchema = z.object({
  coin: z.string(),
  /** At `from`. Null in a record that is not signed: then it is not known. */
  start: decimalSchema.nullable(),
  /** Signed as they are added: start + all of these = end, to the last digit. Lines of nothing are left out. */
  lines: z.array(z.object({ line: accountLineSchema, says: z.string(), amount: decimalSchema })),
  /** At `to`. Of USDC: without the result of positions that are still open. */
  end: decimalSchema,
});

/** Of the period of the rows. Dollars count only dollars, and coins are counted in coins. */
export const totalsSchema = z.object({
  /** USDC first, then every coin that was ever there in this period. */
  accounts: z.array(accountSchema),
  perps: z.object({
    /** Closed trades and funding, less the fees on perps: four lines of the dollar account, added up. To the last digit; `tables` has cents. */
    afterCosts: decimalSchema,
    /** Positions open at `to` that are paid in USDC, at the last price before it. Not dollars yet, so not in the dollar account. */
    openResult: decimalSchema,
    /** Both of them. */
    together: decimalSchema,
  }),
  /** `cost`: what was paid for it (negative: received for a short). Null: there is no price. */
  positions: z.array(
    z.object({
      market: z.string(),
      /** The coin its result is paid in. In a signed record always USDC. */
      paidIn: z.string(),
      size: decimalSchema,
      cost: decimalSchema,
      price: decimalSchema.nullable(),
      result: decimalSchema.nullable(),
    }),
  ),
  /** Size times price of all trades against USDC. */
  traded: decimalSchema,
  /** Only in an overview that is not signed: what the coins were worth at their last price, and all of it together. Null: signed. */
  estimate: z
    .object({
      coins: z.array(z.object({ coin: z.string(), amount: decimalSchema, worth: decimalSchema.nullable() })),
      together: decimalSchema,
    })
    .nullable(),
});

/**
 * What people see: page, CSV and PDF print these tables as they are. Every figure is the sum of figures that stand there. `amount` null:
 * there is none, and `more` says why.
 */
export const tableSchema = z.object({
  title: z.string(),
  rows: z.array(z.object({ says: z.string(), amount: decimalSchema.nullable(), more: z.string() })),
  note: z.string().nullable(),
});

export const appFeesSchema = z.object({
  /** Null: the venue does not say which app it was. */
  address: z.string().nullable(),
  name: z.string().nullable(),
  /** Where the name comes from. */
  source: z.string().nullable(),
  trades: z.number().int(),
  fees: decimalSchema,
});

export const comparisonSchema = z.discriminatedUnion('state', [
  z.object({ state: z.literal('refused'), code: z.literal('trader_record.our_fee_unset'), says: z.string() }),
  z.object({
    state: z.literal('ready'),
    /** The day INTAFACED's fee is the one of. A later price changes nothing in an old record. */
    feeOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    /** Both sums below are over these trades, and no others. */
    trades: z.number().int(),
    /** Trades no app of ours could have carried (settlements, liquidations, yes/no markets, spot purchases), and app fees paid on them. */
    leftOut: z.object({ trades: z.number().int(), appFees: decimalSchema }),
    perpFeeBps: decimalSchema,
    spotFeeBps: decimalSchema,
    paidToApps: decimalSchema,
    withUs: decimalSchema,
    /** Positive: we would have cost less. */
    difference: decimalSchema,
    says: z.string(),
  }),
]);

export const recordResultSchema = z.object({
  completeness: completenessSchema,
  /** True only when every check has passed. */
  signable: z.boolean(),
  /** One sentence: what this is. */
  says: z.string(),
  /** Page one of the files and of the screen, one paragraph each: what it relies on, and what is stated only once. */
  statement: z.array(z.string()),
  /** Where it was read. A stand-in for trying things out is called that. Left out in records from before this was said. */
  exchange: z.string().optional(),
  /** When the venue was read, by its own clock. */
  readAt: instantSchema,
  from: instantSchema,
  /** The last midnight (UTC) at least an hour before the venue was read. Rows and sums are of what came before it. */
  to: instantSchema,
  timeZone: z.literal('UTC'),
  opening: openingSchema.nullable(),
  checks: z.array(checkSchema),
  problem: problemSchema.nullable(),
  notes: z.array(z.string()),
  totals: totalsSchema,
  tables: z.array(tableSchema),
  apps: z.array(appFeesSchema),
  /** Where only the venue's own row says how a fee is split. The fees in total are not affected. */
  split: z.object({
    /** An app took a part, and neither the app's file nor a signed order confirms it. */
    notConfirmed: z.object({ trades: z.number().int(), fees: decimalSchema }),
    /** It could be all of the venue's, or `fees` of it an app's. */
    unclear: z.object({ trades: z.number().int(), fees: decimalSchema }),
  }),
  /** By how much the funding of the period could be off. Null: it adds up exactly. */
  fundingOffBy: decimalSchema.nullable(),
  /** By how much the dollars could be off, because the venue rounds the price of the crumbs of a coin it sells. Null: not at all. */
  dollarsOffBy: decimalSchema.nullable(),
  /** Trades from before the beginning of the venue's list, by two answers. The venue has forgotten them, and we had saved them. */
  savedRows: z.number().int(),
  comparison: comparisonSchema,
  events: z.number().int(),
  /** Who signs, and with a test key that it proves nothing yet: the first line of both files. Null: there is no signed file. */
  signedBy: z.string().nullable(),
  /** Signed files. */
  files: z.array(z.object({ format: fileFormatSchema, sha256: hash, bytes: z.number().int(), keyId: z.string() })),
  /** Overviews, which say on every page and in every row that they are not signed. Only when there is no signed file. */
  overviews: z.array(z.object({ format: fileFormatSchema, bytes: z.number().int() })),
  /** Why there is no signed file. */
  noFile: z.object({ code: z.enum(['trader_record.not_signable', 'trader_record.signing_key_unset']), says: z.string() }).nullable(),
});
export type RecordResult = z.infer<typeof recordResultSchema>;

/** Why a record came to nothing. */
export const failureCodeSchema = z.enum([
  /** The exchange knows nothing about this address. */
  'trader_record.nothing_found',
  /** Everything it has done is newer than the moment at which a record ends now. */
  'trader_record.too_new',
  /** The start that was asked for lies after that moment. */
  'trader_record.from_in_future',
  /** The exchange's answers contradict each other, or changed from one look to the next. Ask again. */
  'trader_record.venue_unsettled',
  /** It lists something that cannot be right, each time. */
  'trader_record.venue_unreadable',
  /** It did not answer for a long time. Ask again. */
  'trader_record.venue_unavailable',
  /** It takes more lookups than one record may make. Ask again, and it goes on from there. */
  'trader_record.not_finished',
  /** Our own fault. */
  'trader_record.internal',
]);
export type FailureCode = z.infer<typeof failureCodeSchema>;

export const recordSchema = z.object({
  id: z.uuid(),
  address: addressSchema,
  state: z.enum(['reading', 'ready', 'failed']),
  /** Whether this record wants its address followed. Of others that do nothing is said. */
  followed: z.boolean(),
  /** Since when, by our clock. Null: it does not want that. */
  followedSince: instantSchema.nullable(),
  /** What somebody needs to delete it: the key its maker got, or for one from before there were keys only its link. */
  deletedBy: z.enum(['key', 'link']),
  progress: z.object({
    step: z.string(),
    trades: z.number().int(),
    funding: z.number().int(),
    transfers: z.number().int(),
    /** The day up to which the trades are read. The exchange lists them from the oldest on. Null: none are read yet. */
    readTo: daySchema.nullable(),
    /**
     * About how long it still takes, by what is left to be read. It can get longer when the answers don't fit together. Null: nobody knows,
     * because the lists are still being read and may have more pages; or it is over, or nothing may be asked.
     */
    minutesLeft: z.number().int().nullable(),
    /** Other records are being made at the same time, so this one takes longer. */
    isBesideOthers: z.boolean(),
  }),
  failure: z.object({ code: failureCodeSchema, says: z.string() }).nullable(),
  result: recordResultSchema.nullable(),
});
export type TraderRecord = z.infer<typeof recordSchema>;

/** Deletes the record it came with. The service keeps only a hash of it, so nobody can look it up later. */
export const deleteKeySchema = z.string().regex(/^[0-9a-f]{64}$/);
/** The answer to whoever made it. The same request sent again gets the same key again, and nothing else ever tells it. */
export const madeRecordSchema = recordSchema.extend({ deleteKey: deleteKeySchema });
export type MadeRecord = z.infer<typeof madeRecordSchema>;

/** What is left of an address once a record of it is deleted. */
export const deletedSchema = z.object({
  /**
   * `nothing`: it was the last record of this address, and everything we had read about it is gone too. `same_address`: another record of it
   * is still there and needs that. `named_elsewhere`: all of it is gone, but the record of somebody who had a transfer with it names it.
   */
  left: z.enum(['nothing', 'same_address', 'named_elsewhere']),
  says: z.string(),
});
export type Deleted = z.infer<typeof deletedSchema>;

/** How fast records are made now, by the share of the exchange's limit this service has and what it is busy with. Null: it has none. */
export const paceSchema = z.object({
  pointsPerMinute: z.number().int().nullable(),
  /** Minutes for an address with a few trades, and for one with some hundred, coins and funding. Busy ones take longer. */
  small: z.number().int().nullable(),
  middle: z.number().int().nullable(),
  /** After so many days without anybody asking for it a record is deleted. Null: only when somebody deletes it. */
  keepDays: z.number().int().nullable(),
});

export const eventTypeSchema = z.enum([
  'opening',
  'trade',
  'funding',
  'deposit',
  'withdrawal',
  'transfer_in',
  'transfer_out',
  'internal',
  'to_vault',
  'from_vault',
  'to_staking',
  'from_staking',
  'reward',
  'other',
]);

const amount = decimalSchema.nullable();
export const eventSchema = z.object({
  seq: z.number().int(),
  time: instantSchema,
  type: eventTypeSchema,
  market: z.string().nullable(),
  side: z.enum(['buy', 'sell']).nullable(),
  size: amount,
  price: amount,
  /** Of a perp trade: what it closed, before fees. Of a coin: never ours, see `statedResult`. */
  result: amount,
  /** Of a sale of coins: the result as the venue states it. We do not know what it takes for the cost of coins that were sent. */
  statedResult: amount,
  venueFee: amount,
  appFee: amount,
  feeToken: z.string().nullable(),
  app: z.string().nullable(),
  funding: amount,
  /** The coin the next two columns are in. */
  token: z.string().nullable(),
  change: amount,
  /** Without the result of positions that are still open. Null in a record that is not signed. */
  balanceAfter: amount,
  hash: z.string().nullable(),
  tradeId: z.string().nullable(),
  note: z.string().nullable(),
});
export type RecordEvent = z.infer<typeof eventSchema>;

export const publicKeySchema = z.object({
  keyId: z.string(),
  label: z.string(),
  test: z.boolean(),
  algorithm: z.literal('Ed25519'),
  publicKeyPem: z.string(),
});

export const verificationSchema = z.object({
  /** True only when the file is ours and every byte is as we signed it. */
  genuine: z.boolean(),
  code: z.enum(['genuine', 'changed', 'unknown_key', 'no_signature']),
  keyId: z.string().nullable(),
  /** The key is a TEST key, which anybody could have made. */
  test: z.boolean(),
  says: z.string(),
});
export type Verification = z.infer<typeof verificationSchema>;
