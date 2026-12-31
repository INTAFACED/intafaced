import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', check: 'venueTradeClear' } as const;
const WRITE = { caller: 'scope', scope: 'trade:write', check: 'venueTradeClear' } as const;

const owner = z.string().max(64);
const amount = z.string();

/** Why nothing could be read. `nothing_there` is only said when the exchange itself says it. */
export const ACCOUNT_READ_FAILURES = [
  'not_an_address',
  'nothing_there',
  'nothing_to_copy',
  'no_answer',
  'unreadable',
  'too_many_waiting',
  /** Said to somebody without an account who asked again and again. */
  'too_often',
] as const;
export const ACCOUNT_COPY_REFUSALS = ['has_traded', 'money_on_its_way', 'read_again'] as const;

/** Every amount is in dollars unless it says otherwise. */
const source = {
  /** Whose account it is. Only the person who pasted it gets this answer. Null: a borrowed book, and whose that is nobody is told. */
  address: z.string().nullable(),
  at: z.string(),
  /** False: the account was trading while it was read, so an order or a trade of that second may be missing. */
  steady: z.boolean(),
  /** The exchange named only a part of the orders that wait there, so any of the others may be a stop. Absent: it named all. */
  ordersCut: z.literal(true).optional(),
  /** What the account is worth there, and what the copy is worth here at the same prices. */
  there: amount,
  here: amount,
  /** About what the address holds in vaults and in staking, which can't be copied. Null: not known, or not yet. */
  elsewhere: amount.nullable(),
  /** What the account has there and the copy doesn't, those worth most first. */
  left: z.array(
    z.object({
      what: z.enum(['position', 'order', 'coin']),
      name: z.string(),
      side: z.enum(['long', 'short', 'buy', 'sell']).nullable(),
      size: amount,
      worth: amount.nullable(),
      why: z.enum(['not_here', 'in_slices', 'unknown_kind', 'closes_nothing', 'coin_missing', 'too_many']),
    }),
  ),
  /** `left` names a hundred at most. */
  leftInAll: z.number().int(),
  /** Coins that became dollars at the exchange's price: other dollars, and coins that a loan stood on. */
  turned: z.array(z.object({ coin: z.string(), amount, dollars: amount, why: z.enum(['other_dollar', 'loan']) })),
};

/** Everything the copy will hold, worked out by the play-money exchange's own rules before anything is saved. */
export const accountFoundSchema = z.object({
  ...source,
  /** What the exchange counted for it from its first day until it was read, with vaults, staking and what came in and went out. Null: not known, or not yet. */
  history: z.array(z.object({ at: z.string(), worth: amount })).nullable(),
  /** Without the open results. */
  dollars: amount,
  positions: z.array(
    z.object({
      symbol: z.string(),
      side: z.enum(['long', 'short']),
      size: amount,
      entry: amount,
      leverage: z.number(),
      isolated: z.boolean(),
      margin: amount,
      value: amount,
      result: amount,
      /** By the rules here. Null: at no price. */
      liquidation: amount.nullable(),
    }),
  ),
  orders: z.array(
    z.object({
      id: z.string(),
      symbol: z.string(),
      side: z.enum(['buy', 'sell']),
      kind: z.enum(['limit', 'stop', 'target']),
      /** The price it wakes up at. Null: it stands in the book already. */
      trigger: amount.nullable(),
      /** Its limit, or the worst price it takes when it trades at the market (`limit` false). */
      price: amount,
      limit: z.boolean(),
      size: amount,
      closesOnly: z.boolean(),
      placedAt: z.string(),
      /** The `id` of the entry it waits behind. */
      behind: z.string().nullable(),
    }),
  ),
  coins: z.array(z.object({ coin: z.string(), size: amount, worth: amount })),
});

const accountReadingSchema = z.object({
  id: z.string(),
  /** Which of the lent ones it is, by the number it was offered under. Null: an address was pasted. */
  book: z.string().nullish(),
  state: z.enum(['waiting', 'reading', 'failed', 'done']),
  /** How many people are read first. */
  ahead: z.number().int(),
  failure: z.enum(ACCOUNT_READ_FAILURES).nullable(),
  /** What was pasted is a key that only trades for an account. That account was read. */
  byKey: z.boolean(),
  /** Other accounts of the same person there, with money and trades of their own that are not in this one. */
  others: z.array(z.object({ name: z.string(), address: z.string() })),
  found: accountFoundSchema.nullable(),
});

export const accountCopyViewSchema = z.object({
  /** Chart of the active borrowed copy. No source address, trades or account identifiers. */
  chart: accountFoundSchema.shape.history.unwrap().optional(),
  /** The last address the person asked for. It is remembered for a quarter of an hour. */
  reading: accountReadingSchema.nullable(),
  /** The play-money account that stands here now. */
  stands: z.string(),
  /** The person has traded on it or moved money, so nothing takes its place without their yes. */
  traded: z.boolean(),
  /** The deposits that arrived on another account of this person here: the one from before a copy, or a copy that is gone. `stands` lists none of them. */
  paidElsewhere: z.array(z.string()).optional(),
  /** What the account that stands here now is a copy of. */
  copy: z
    .object({
      ...source,
      /** The reading it was made of. */
      reading: z.string(),
      copiedAt: z.string(),
      positions: z.number().int(),
      orders: z.number().int(),
      coins: z.number().int(),
      /** What happened there before the copy. It is read behind it, and nothing of it counts as traded here. Null: a borrowed book. */
      past: z
        .object({
          /** `missing`: the exchange didn't tell it. The times say something when it is `here`. */
          state: z.enum(['coming', 'here', 'missing']),
          trades: z.number().int(),
          /** From here on no trade is missing. Null: there never was an older one. */
          tradesFrom: z.string().nullable(),
          fundingFrom: z.string().nullable(),
          /** Funding from before `fundingFrom` is still being read. Everything else is here. */
          older: z.boolean(),
          /** Trades in a coin that nobody can own here, or paid in another dollar. */
          left: z.number().int(),
        })
        .nullable(),
    })
    .nullable(),
  /** Why what was read isn't copied, or what was asked for not done. */
  refused: z.enum(ACCOUNT_COPY_REFUSALS).nullable(),
});

const refusals: Refusals = Object.freeze({
  'trade.account_copy_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.account_copy_request_invalid': 'BAD_REQUEST',
});

const OWNER = '0x1111111111111111111111111111111111111111';
const PUBLIC = '0x2222222222222222222222222222222222222222';
const VISITOR = '11111111-1111-4111-8111-111111111111';

/** What was read, and what stands here now. */
export const ACCOUNT_COPY_GET = defineProcedure({
  ...base,
  name: 'trade.accountCopy.get',
  kind: 'query',
  path: 'accountCopy.get',
  access: READ,
  refusals,
  input: z.object({ owner }),
  output: accountCopyViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER } },
    { verdict: 'refuse', input: {} },
  ],
});

const borrowedBooksSchema = z.object({
  books: z.array(
    z.object({
      id: z.string(),
      worth: amount,
      trades: z.number().int(),
      /** The largest first. */
      markets: z.array(z.string()),
      /** How many of them have no stop. */
      noStop: z.number().int(),
    }),
  ),
});

/** Real books from the public chain, for whoever has no address of their own at hand. Empty: they are being picked, or none was found. */
export const ACCOUNT_COPY_BOOKS = defineProcedure({
  ...base,
  name: 'trade.accountCopy.books',
  kind: 'query',
  path: 'accountCopy.books',
  access: READ,
  refusals,
  input: z.object({}),
  output: borrowedBooksSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: null },
  ],
});

/**
 * Reads a public account of the real exchange, or a borrowed book (`accountCopy.books`). It answers at once, and `accountCopy.get` says how far it is. Somebody who has never traded
 * on their play-money account gets the copy by itself, right behind what was read. The address travels only in the body, so it stands in no
 * log.
 */
export const ACCOUNT_COPY_READ = defineProcedure({
  ...base,
  name: 'trade.accountCopy.read',
  kind: 'mutation',
  path: 'accountCopy.read',
  access: WRITE,
  refusals,
  input: z.union([z.strictObject({ owner, address: z.string().max(200) }), z.strictObject({ owner, book: z.string().max(40) })]),
  output: accountCopyViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, address: PUBLIC } },
    { verdict: 'accept', input: { owner: OWNER, book: '1766570000000-1' } },
    { verdict: 'refuse', input: { owner: OWNER } },
    { verdict: 'refuse', input: { owner: OWNER, address: PUBLIC, book: '1766570000000-1' } },
  ],
});

/**
 * Copies what was read into the person's own play-money account. One reading never makes a second copy. `over` names the account (`stands`)
 * that the person allowed to be set aside although they have traded on it.
 */
export const ACCOUNT_COPY_TAKE = defineProcedure({
  ...base,
  name: 'trade.accountCopy.take',
  kind: 'mutation',
  path: 'accountCopy.take',
  access: WRITE,
  refusals,
  input: z.object({ owner, reading: z.string().max(40), over: z.string().max(20).nullable() }),
  output: accountCopyViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, reading: '1766570000000-1', over: null } },
    { verdict: 'accept', input: { owner: OWNER, reading: '1766570000000-1', over: '7' } },
    { verdict: 'refuse', input: { owner: OWNER, reading: '1766570000000-1' } },
    { verdict: 'refuse', input: { owner: OWNER, over: null } },
  ],
});

/**
 * Takes the copy back: the account from before it stands there again, as it was. `stands` names the copy, so the same call again does nothing.
 * `evenTraded`: the person said that what they did on it since goes too.
 */
export const ACCOUNT_COPY_CLEAR = defineProcedure({
  ...base,
  name: 'trade.accountCopy.clear',
  kind: 'mutation',
  path: 'accountCopy.clear',
  access: WRITE,
  refusals,
  input: z.object({ owner, stands: z.string().max(20), evenTraded: z.boolean() }),
  output: accountCopyViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, stands: '7', evenTraded: false } },
    { verdict: 'refuse', input: { owner: OWNER, stands: '7' } },
  ],
});

/** Forgets whose account the copy was made of, here and wherever it was written down. The copy stays, with what the person did on it. */
export const ACCOUNT_COPY_FORGET = defineProcedure({
  ...base,
  name: 'trade.accountCopy.forget',
  kind: 'mutation',
  path: 'accountCopy.forget',
  access: WRITE,
  refusals,
  input: z.object({ owner, stands: z.string().max(20) }),
  output: accountCopyViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, stands: '7' } },
    { verdict: 'refuse', input: { owner: OWNER } },
  ],
});

/**
 * The same reading for somebody without an account here, who only looks: nothing is copied, and the address is written down nowhere. `visitor` is a
 * name the browser makes up that nobody can guess: whoever has it sees this reading, for a quarter of an hour. With neither an address nor a book
 * it says how far the last one is. All of it travels in the body, so neither stands in a log.
 */
export const ACCOUNT_LOOK_READ = defineProcedure({
  ...base,
  name: 'trade.accountLook.read',
  kind: 'mutation',
  path: 'accountLook.read',
  access: { caller: 'public' },
  refusals,
  input: z.union([
    z.strictObject({ visitor: z.string().guid(), address: z.string().max(200) }),
    z.strictObject({ visitor: z.string().guid(), book: z.string().max(40) }),
    z.strictObject({ visitor: z.string().guid() }),
  ]),
  output: z.object({ reading: accountReadingSchema.nullable() }),
  samples: [
    { verdict: 'accept', input: { visitor: VISITOR, address: PUBLIC } },
    { verdict: 'accept', input: { visitor: VISITOR, book: '1766570000000-1' } },
    { verdict: 'accept', input: { visitor: VISITOR } },
    { verdict: 'refuse', input: { address: PUBLIC } },
    { verdict: 'refuse', input: { visitor: 'me', address: PUBLIC } },
  ],
});

/** What the account of a reading did before it was read. Every list begins with the newest. */
const accountBeforeSchema = z.object({
  before: z
    .object({
      /**
       * `coming`: nothing is known yet while the lists are empty. Once trades stand in them no more will come, and only what holding the newest one
       * cost is still being read. `missing`: the exchange didn't tell it. `too_often`: too many ask right now. Both can be asked again a minute later.
       */
      state: z.enum(['coming', 'here', 'missing', 'too_often']),
      /** A borrowed book. One exact fill would say whose it is, so it has only closed trades, with their day. */
      lent: z.boolean(),
      /** From here on no trade is missing. Null: there never was an older one, or the lists are empty and `state` isn't `here`. */
      from: z.string().nullable(),
      /** Trades in futures that are over. `result` is after their fees, and what holding them cost or brought is not in it. */
      closed: z.array(
        z.object({
          symbol: z.string(),
          side: z.enum(['long', 'short']),
          result: amount,
          closedAt: z.string(),
          /** How it went, exact. Never there for a borrowed book. */
          trade: z
            .object({
              openedAt: z.string(),
              size: amount,
              /** Both are averages over its fills, rounded half up. */
              entry: amount,
              exit: amount,
              /** Before fees: `result` is this less `fees`. */
              made: amount,
              fees: amount,
              fills: z.number().int(),
              /** Below zero: it was paid. Null: not known to the last hour, or it isn't the newest trade. */
              funding: amount.nullable(),
            })
            .optional(),
        }),
      ),
      fills: z.array(
        z.object({
          id: z.string(),
          symbol: z.string(),
          side: z.enum(['buy', 'sell']),
          size: amount,
          price: amount,
          /** Null: it was not paid in dollars. */
          fee: amount.nullable(),
          /** What it made without fees. Null: it closed nothing. */
          made: amount.nullable(),
          at: z.string(),
        }),
      ),
    })
    .nullable(),
});

export const ACCOUNT_TRADES_FAILURES = [
  'not_an_address',
  /** Only said when the exchange itself says it. */
  'no_trades',
  'no_answer',
  'unreadable',
  'too_many_waiting',
  /** Too many addresses were asked for from the same place. */
  'too_often',
] as const;

/** Every finished trade in futures that the exchange still tells of a public address. It is nobody's account here and never becomes one. */
export const accountTradesSchema = z.object({
  /** The address the trades are of, told only to whoever pasted it. It differs from what was typed when that was a key that only trades (`byKey`). */
  address: z.string(),
  byKey: z.boolean(),
  /** Other accounts of the same person there, told where this one has no trade. */
  others: z.array(z.object({ name: z.string(), address: z.string() })),
  state: z.enum(['reading', 'here', 'failed']),
  failure: z.enum(ACCOUNT_TRADES_FAILURES).nullable(),
  version: z.number().int(),
  /** What is still being read. What stands here already is right without it. */
  coming: z.enum(['older', 'funding']).nullable(),
  /** The oldest fill that is read. Since then none is missing. */
  from: z.string().nullable(),
  /** The newest first. Null: the same as in the version that was `seen`. */
  trades: z
    .array(
      z.object({
        symbol: z.string(),
        side: z.enum(['long', 'short']),
        openedAt: z.string(),
        closedAt: z.string(),
        size: amount,
        /** Averages over its fills, rounded half up. */
        entry: amount,
        exit: amount,
        /** Before fees and funding. */
        made: amount,
        fees: amount,
        /** Below zero: it was paid. Null: not known, or not yet. */
        funding: amount.nullable(),
        /** False: on some days another trade stood in the same market. What the two paid then is in `fundingApart`, not in `funding`. */
        fundingWhole: z.boolean(),
        liquidated: z.boolean(),
      }),
    )
    .nullable(),
  /** Trades that ended and can't be told whole: they began before `from`, or paid a fee that is no dollar. */
  cut: z.number().int(),
  open: z.number().int(),
  /** What all fills in futures made after dollar fees, less the trades above. */
  apart: amount,
  /** Funding since the first of these trades that is in none of them. Null: not known, or not yet. */
  fundingApart: amount.nullable(),
  /** Times a coin itself was bought or sold. */
  coinFills: z.number().int(),
  /** The exchange lists trades from before `from`, and they couldn't be read. */
  olderUnread: z.boolean(),
});

/**
 * What really made a public address money, for whoever pasted it. With an address it begins to read, and without one it says how far it is. `visitor` is a
 * name the browser makes up. It and the address travel only in the body, so neither stands in a log. No key or signature is ever asked for.
 */
export const ACCOUNT_LOOK_TRADES = defineProcedure({
  ...base,
  name: 'trade.accountLook.trades',
  kind: 'mutation',
  path: 'accountLook.trades',
  access: { caller: 'public' },
  refusals,
  input: z.strictObject({
    visitor: z.string().guid(),
    address: z.string().max(200).nullable(),
    seen: z.number().int().nullable(),
  }),
  output: z.object({ past: accountTradesSchema.nullable() }),
  samples: [
    { verdict: 'accept', input: { visitor: VISITOR, address: PUBLIC, seen: null } },
    { verdict: 'accept', input: { visitor: VISITOR, address: null, seen: 2 } },
    { verdict: 'refuse', input: { visitor: VISITOR } },
    { verdict: 'refuse', input: { visitor: 'me', address: PUBLIC, seen: null } },
  ],
});

/** The first call asks the exchange, and the next ones say how far it is. Null: that reading is gone, or another account was asked for since. */
export const ACCOUNT_COPY_BEFORE = defineProcedure({
  ...base,
  name: 'trade.accountCopy.before',
  kind: 'query',
  path: 'accountCopy.before',
  access: READ,
  refusals,
  input: z.object({ owner, reading: z.string().max(40) }),
  output: accountBeforeSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, reading: '1766570000000-1' } },
    { verdict: 'refuse', input: { owner: OWNER } },
  ],
});

/** The same for somebody without an account here. `visitor` travels in the body, so it stands in no log. */
export const ACCOUNT_LOOK_BEFORE = defineProcedure({
  ...base,
  name: 'trade.accountLook.before',
  kind: 'mutation',
  path: 'accountLook.before',
  access: { caller: 'public' },
  refusals,
  input: z.strictObject({ visitor: z.string().guid(), reading: z.string().max(40) }),
  output: accountBeforeSchema,
  samples: [
    { verdict: 'accept', input: { visitor: VISITOR, reading: '1766570000000-1' } },
    { verdict: 'refuse', input: { visitor: VISITOR } },
    { verdict: 'refuse', input: { visitor: 'me', reading: '1766570000000-1' } },
  ],
});

/** The books of `accountCopy.books`, for somebody without an account here. */
export const ACCOUNT_LOOK_BOOKS = defineProcedure({
  ...base,
  name: 'trade.accountLook.books',
  kind: 'query',
  path: 'accountLook.books',
  access: { caller: 'public' },
  refusals,
  input: z.object({}),
  output: borrowedBooksSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: null },
  ],
});
