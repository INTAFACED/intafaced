import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { optionsCatalogueAnswer, optionsPolicyAnswer } from './trade-call-schemas.js';

// Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends.
/** svc-trade `options.*`, one record per call: svc-trade mounts each (`mountRecord`) and every app caller calls it by its record. */

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const TRADE_OPTIONS_POLICY = defineProcedure({
  ...base,
  name: 'trade.options.policy',
  kind: 'query',
  path: 'options.policy',
  access: { caller: 'public' },
  refusals: {},
  input: NO_INPUT,
  output: optionsPolicyAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_OPTIONS_CATALOGUE = defineProcedure({
  ...base,
  name: 'trade.options.catalogue',
  kind: 'query',
  path: 'options.catalogue',
  access: { caller: 'scope', scope: 'trade:read' },
  refusals: {
    'trade.options_catalogue_limit_unset': 'PRECONDITION_FAILED',
    'trade.options_catalogue_cursor_invalid': 'BAD_REQUEST',
    'trade.options_catalogue_expiry_invalid': 'BAD_REQUEST',
  },
  input: z.object({
    underlying: z.string().optional(),
    expiry: z.string().optional(),
    limit: z.number().int().optional(),
    cursor: z.string().optional(),
  }),
  output: optionsCatalogueAnswer,
  samples: [
    { verdict: 'accept', input: { underlying: 'BTC', limit: 500 } },
    { verdict: 'refuse', input: 42 },
  ],
});

const decimalString = z.string().regex(/^-?\d+(\.\d{1,18})?$/, 'a decimal string');

/** The caller's paper options balance (#13806): paper figures only, never a real balance. */
export const paperOptionsAccountAnswer = z
  .object({
    asset: z.string(),
    startBalance: decimalString,
    cash: decimalString,
    held: decimalString,
    buyingPower: decimalString,
    paper: z.literal(true),
  })
  .strict();

export const TRADE_OPTIONS_PAPER_ACCOUNT = defineProcedure({
  ...base,
  name: 'trade.options.paperAccount',
  kind: 'query',
  path: 'options.paperAccount',
  access: { caller: 'scope', scope: 'trade:read' },
  refusals: { 'trade.paper_options_balance_unset': 'PRECONDITION_FAILED' },
  input: NO_INPUT,
  output: paperOptionsAccountAnswer,
  samples: [{ verdict: 'accept' }],
});

/** One paper option position, open or settled at expiry. */
export const paperOptionPosition = z
  .object({
    marketId: z.string(),
    symbol: z.string(),
    underlying: z.string(),
    type: z.enum(['call', 'put']),
    strike: decimalString,
    expiry: z.string(),
    side: z.literal('long'),
    qty: decimalString,
    contractSize: decimalString,
    avgPrice: decimalString,
    cost: decimalString,
    realized: decimalString,
    mark: decimalString.nullable(),
    unrealized: decimalString.nullable(),
    settledAt: z.string().nullable(),
    settleMark: decimalString.nullable(),
    paper: z.literal(true),
  })
  .strict();

export const TRADE_OPTIONS_PAPER_POSITIONS = defineProcedure({
  ...base,
  name: 'trade.options.paperPositions',
  kind: 'query',
  path: 'options.paperPositions',
  access: { caller: 'scope', scope: 'trade:read' },
  refusals: { 'trade.paper_options_balance_unset': 'PRECONDITION_FAILED' },
  input: NO_INPUT,
  output: z.array(paperOptionPosition),
  samples: [{ verdict: 'accept' }],
});
