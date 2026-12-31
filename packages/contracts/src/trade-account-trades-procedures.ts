/** Every finished trade of a public address. In a file of its own, because a page needs it only once somebody opens the window for it. */
import { z } from 'zod';
import { defineProcedure } from './procedure.js';
import { PUBLIC, refusals, VISITOR } from './trade-account-copy-procedures.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const amount = z.string();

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
