import { defineProcedure } from './procedure.js';
import { storeIdInputSchema, storeSchema, storeListInputSchema, storeListSchema, storeCreateInputSchema } from './merchant-stores.js';
import { z } from 'zod';

// Written by tooling/codemod/call-records from the router; edit freely, the codemod only appends.
/** svc-pay `merchantStores.*`, one record per call: svc-pay mounts each (`mountRecord`) and every app caller calls it by its record. */

const base = { service: 'svc-pay', module: 'pay', transport: 'trpc' } as const;

export const PAY_MERCHANT_STORES_ARCHIVE = defineProcedure({
  ...base,
  name: 'pay.merchantStores.archive',
  kind: 'mutation',
  path: 'merchantStores.archive',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: storeIdInputSchema,
  output: storeSchema,
  samples: [
    { verdict: 'accept', input: { storeId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_STORES_REOPEN = defineProcedure({
  ...base,
  name: 'pay.merchantStores.reopen',
  kind: 'mutation',
  path: 'merchantStores.reopen',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: storeIdInputSchema,
  output: storeSchema,
  samples: [
    { verdict: 'accept', input: { storeId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_STORES_LIST = defineProcedure({
  ...base,
  name: 'pay.merchantStores.list',
  kind: 'query',
  path: 'merchantStores.list',
  access: { caller: 'anyScope', scopes: ['pay:onboard', 'pay:read'], module: 'pay' },
  refusals: {},
  input: storeListInputSchema,
  output: storeListSchema,
  samples: [
    { verdict: 'accept', input: {} },
    { verdict: 'refuse', input: 42 },
  ],
});

export const PAY_MERCHANT_STORES_CREATE = defineProcedure({
  ...base,
  name: 'pay.merchantStores.create',
  kind: 'mutation',
  path: 'merchantStores.create',
  access: { caller: 'anyScope', scopes: ['pay:write', 'pay:onboard'], module: 'pay', check: 'teamMember' },
  refusals: {},
  input: storeCreateInputSchema,
  checks: { store_timezone_holds: { at: 'input.timezone', says: 'an IANA time zone, such as Europe/Berlin' } },
  output: z.object({ store: storeSchema, replayed: z.boolean() }).strict(),
  samples: [
    { verdict: 'accept', input: { requestId: '11111111-1111-4111-8111-111111111111', name: 'USDC', timezone: 'Europe/Berlin' } },
    { verdict: 'refuse', input: 42 },
    {
      verdict: 'refuse',
      by: 'store_timezone_holds',
      input: { requestId: '11111111-1111-4111-8111-111111111111', name: 'USDC', timezone: 'an' },
    },
  ],
});
