import { z } from 'zod';
import { defineProcedure, type ProcedureOutput, type RefusalStatus, type Refusals } from './procedure.js';

const base = { service: 'svc-indexer', module: 'indexer', transport: 'trpc' } as const;

const PUBLIC_CHAIN = { caller: 'jurisdiction', module: 'indexer', plane: 'protocol' } as const;

const refuse = (status: RefusalStatus, ...codes: readonly string[]): Refusals =>
  Object.fromEntries(codes.map((code) => [code, status] as const));
const refusals = (...parts: readonly Refusals[]): Refusals => Object.freeze(Object.assign({}, ...parts) as Refusals);

const SERVING = refusals(
  refuse(
    'SERVICE_UNAVAILABLE',
    'indexer.halted',
    'indexer.chain_not_configured',
    'indexer.venue_unset',
    'indexer.chain_unreachable',
    'indexer.chain_id_mismatch',
    'indexer.venue_not_deployed',
    'indexer.malformed_block',
    'indexer.start_height_above_tip',
    'indexer.start_height_unavailable',
  ),
  refuse('PRECONDITION_FAILED', 'indexer.clob_fixture_not_live'),
);
const UNWIRED = refuse('SERVICE_UNAVAILABLE', 'indexer.explorer_unwired');
const LIST_LIMIT = refuse('BAD_REQUEST', 'indexer.explorer_list_limit_unset');
const STATE_GONE = refuse('PRECONDITION_FAILED', 'indexer.state_unavailable');

export const INDEXER_ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const HASH = /^0x[0-9a-fA-F]{64}$/;
export const INDEXER_SYMBOL_MAX_CHARS = 32;

const chainIdSchema = z.number().int();
const addressSchema = z.string().regex(INDEXER_ADDRESS, 'must be a 20-byte hex address');

export const clobHonestySchema = z.object({
  live: z.boolean(),
  kind: z.enum(['unset', 'fixture', 'sovereign-venue', 'unpublished']),
  reserves: z.literal(false),
});

const txCursorSchema = z.object({
  height: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  index: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  hash: z.string().regex(HASH),
});
const txNextCursorSchema = z.object({ height: z.number().int(), index: z.number().int(), hash: z.string() }).nullable();

const tokenSchema = z.object({
  address: z.string(),
  symbol: z.string().nullable(),
  name: z.string().nullable(),
  decimals: z.number().int().nullable(),
});

const addressTxRowSchema = z.object({
  chainId: z.number().int(),
  hash: z.string(),
  blockHeight: z.number().int(),
  blockHash: z.string(),
  index: z.number().int(),
  timestamp: z.number().int(),
  /** Null, and `to` with it, on a network read by its transfers alone: who sent the transaction isn't known there. */
  from: z.string().nullable(),
  to: z.string().nullable(),
  status: z.enum(['success', 'failed']),
  revertReason: z.string().nullable(),
  transfers: z.array(
    z.object({
      token: tokenSchema.omit({ name: true }),
      from: z.string(),
      to: z.string(),
      amount: z.string(),
      direction: z.enum(['in', 'out', 'self']),
    }),
  ),
  /** The network's own coin, in wei: what the transaction carried, and what a contract moved while it ran. */
  native: z.array(
    z.object({
      from: z.string(),
      to: z.string(),
      amount: z.string(),
      direction: z.enum(['in', 'out', 'self']),
    }),
  ),
  /** What the asked address paid the network for it, in wei, all of it: nothing where somebody else sent it. Left out: not known. */
  fee: z.string().optional(),
});

const addressInput = z.object({ chainId: chainIdSchema, address: addressSchema });

const A = '0x' + 'a'.repeat(40);
const H = '0x' + 'd'.repeat(64);

export const INDEXER_EXPLORER_ADDRESS_TXS = defineProcedure({
  ...base,
  name: 'indexer.explorer.address.txs',
  kind: 'query',
  path: 'explorer.address.txs',
  access: PUBLIC_CHAIN,
  refusals: refusals(SERVING, UNWIRED, LIST_LIMIT),
  input: z.object({
    chainId: chainIdSchema,
    address: addressSchema,
    cursor: txCursorSchema.optional(),
    limit: z.number().int().min(1).optional(),
    /** So many pages in one answer, as if each had been asked for after the one before. Left out: one. */
    pages: z.number().int().min(1).max(10).optional(),
  }),
  output: z.object({
    rows: z.array(addressTxRowSchema),
    nextCursor: txNextCursorSchema,
    /** The `pages` that were asked for, said again. A service from before that input leaves it out, and its answer is one page. */
    pages: z.number().int().min(1).optional(),
    /** False: the node gave no trace for some block, so a coin that a contract moved there may be missing. */
    traced: z.boolean(),
    asOf: z.string(),
    /** Null when nothing here reads this network: then no row is not the same as nothing moved. */
    asOfHeight: z.number().int().nullable(),
    /**
     * The network's newest block, as it was seen last. While `asOfHeight` is far below it, newer transfers are missing from `rows`. Null: not seen yet.
     * Left out: this network isn't followed block by block, or the service is older than this field.
     */
    networkHeight: z.number().int().nullable().optional(),
    /** Only on a network read wallet by wallet: the coins looked for, and the unix second it looks back to. */
    coverage: z.object({ tokens: z.array(z.string()), since: z.number().int() }).optional(),
  }),
  samples: [
    { verdict: 'accept', input: { chainId: 84532, address: A } },
    { verdict: 'accept', input: { chainId: 84532, address: A, cursor: { height: 1, index: 0, hash: H }, limit: 1 } },
    { verdict: 'accept', input: { chainId: 84532, address: A, pages: 10 } },
    { verdict: 'refuse', input: { chainId: 84532, address: A, pages: 11 } },
    { verdict: 'refuse', input: { chainId: 84532, address: 'not-an-address' } },
  ],
});

export const INDEXER_EXPLORER_ADDRESS_SUMMARY = defineProcedure({
  ...base,
  name: 'indexer.explorer.address.summary',
  kind: 'query',
  path: 'explorer.address.summary',
  access: PUBLIC_CHAIN,
  refusals: refusals(SERVING, UNWIRED, STATE_GONE),
  input: addressInput,
  output: z.object({
    kind: z.enum(['account', 'contract']).nullable(),
    balance: z.string().nullable(),
    asOfHeight: z.number().int().nullable(),
    asOf: z.string(),
  }),
  samples: [
    { verdict: 'accept', input: { chainId: 84532, address: A } },
    { verdict: 'refuse', input: { chainId: 84532 } },
  ],
});

export const INDEXER_PROCEDURES = [INDEXER_EXPLORER_ADDRESS_TXS, INDEXER_EXPLORER_ADDRESS_SUMMARY] as const;

export const INDEXER_REFUSAL_CODES: readonly string[] = [...new Set(INDEXER_PROCEDURES.flatMap((r) => Object.keys(r.refusals)))];

export type ClobHonesty = z.infer<typeof clobHonestySchema>;
export type ExplorerAddressTxsPage = ProcedureOutput<typeof INDEXER_EXPLORER_ADDRESS_TXS>;
