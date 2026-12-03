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
