import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'trade:read', module: 'trade' } as const;
const WRITE = { caller: 'scope', scope: 'trade:write', module: 'trade' } as const;

const decimal = z.string().regex(/^-?[0-9]+(\.[0-9]+)?$/);
const typed = z.string().max(64).optional().nullable();
const owner = z.string().max(64);
const symbol = z.string().min(3).max(64);

export const AUTO_TOP_UP_STOPS = ['cap', 'permission_cap', 'unsettled'] as const;
export const AUTO_TOP_UP_ADD_STATES = ['sending', 'added', 'refused'] as const;

export const autoTopUpViewSchema = z.object({
  venue: z.object({ id: z.string(), name: z.string(), test: z.boolean() }),
  owner: z.string(),
  symbol: z.string(),
  asset: z.string(),
  position: z
    .object({
      margin: decimal,
      unrealisedPnl: decimal,
      marginWithResult: decimal,
      asOf: z.string(),
    })
    .nullable(),
  permission: z
    .object({
      agentAddress: z.string(),
      agentName: z.string(),
      approved: z.boolean(),
      cap: decimal,
      used: decimal,
      room: decimal,
      validUntil: z.string().nullable().optional(),
      renewBefore: z.string().nullable().optional(),
      needsRenewal: z.boolean().optional(),
      revokePending: z.boolean().optional(),
    })
    .nullable(),
  setting: z
    .object({
      on: z.boolean(),
      triggerLevel: decimal,
      amountEach: decimal,
      cap: decimal,
      added: decimal,
      room: decimal,
      armed: z.boolean(),
      stopped: z.enum(AUTO_TOP_UP_STOPS).nullable(),
    })
    .nullable(),
  topUps: z.array(
    z.object({
      sequence: z.number().int(),
      changeKey: z.string(),
      amount: decimal,
      marginAt: decimal,
      state: z.enum(AUTO_TOP_UP_ADD_STATES),
      refusal: z.string().nullable(),
      at: z.string(),
    }),
  ),
  next: z
    .object({
      step: z.enum(['approve_agent', 'revoke_agent']).optional(),
      actionKey: z.string(),
      digest: z.string(),
      typedData: z.object({
        domain: z.record(z.string(), z.union([z.string(), z.number()])),
        types: z.record(z.string(), z.array(z.object({ name: z.string(), type: z.string() }))),
        primaryType: z.string(),
        message: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()])),
      }),
    })
    .nullable(),
});

const refuse = (map: Record<string, 'NOT_FOUND' | 'CONFLICT' | 'BAD_REQUEST' | 'FORBIDDEN' | 'SERVICE_UNAVAILABLE'>): Refusals =>
  Object.freeze(map);

const COMMON = {
  'trade.auto_top_up_unavailable': 'SERVICE_UNAVAILABLE',
  'trade.auto_top_up_request_invalid': 'BAD_REQUEST',
} as const;

const OWNER = '0x1111111111111111111111111111111111111111';

export const AUTO_TOP_UP_GET = defineProcedure({
  ...base,
  name: 'trade.autoTopUp.get',
  kind: 'query',
  path: 'autoTopUp.get',
  access: READ,
  refusals: refuse({ ...COMMON }),
  input: z.object({ owner, symbol }),
  output: autoTopUpViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, symbol: 'BTC-PERP' } },
    { verdict: 'refuse', input: { owner: OWNER, symbol: '' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const AUTO_TOP_UP_SET = defineProcedure({
  ...base,
  name: 'trade.autoTopUp.set',
  kind: 'mutation',
  path: 'autoTopUp.set',
  access: WRITE,
  refusals: refuse({
    ...COMMON,
    'trade.auto_top_up_field_invalid': 'BAD_REQUEST',
    'trade.auto_top_up_no_position': 'CONFLICT',
    'trade.auto_top_up_agent_key_unset': 'SERVICE_UNAVAILABLE',
  }),
  input: z.object({
    owner,
    symbol,
    triggerLevel: typed,
    amountEach: typed,
    cap: typed,
    permissionCap: typed,
    /** Instead of one cap for all trades: their own caps add up to it. */
    capsAddUp: z.literal(true).optional(),
  }),
  output: autoTopUpViewSchema,
  samples: [
    {
      verdict: 'accept',
      input: { owner: OWNER, symbol: 'BTC-PERP', triggerLevel: '100', amountEach: '10', cap: '50', permissionCap: '60' },
    },
    {
      verdict: 'accept',
      input: { owner: OWNER, symbol: 'BTC-PERP', triggerLevel: '100', amountEach: '10', cap: '50', capsAddUp: true },
    },
    { verdict: 'refuse', input: { owner: OWNER, symbol: '' } },
    { verdict: 'refuse', input: {} },
  ],
});

export const AUTO_TOP_UP_SUBMIT_PERMISSION = defineProcedure({
  ...base,
  name: 'trade.autoTopUp.submitPermission',
  kind: 'mutation',
  path: 'autoTopUp.submitPermission',
  access: WRITE,
  refusals: refuse({
    ...COMMON,
    'trade.auto_top_up_not_asked': 'CONFLICT',
    'trade.auto_top_up_agent_key_unset': 'SERVICE_UNAVAILABLE',
  }),
  input: z.object({
    owner,
    symbol,
    actionKey: z.string().min(3).max(200),
    signature: z.object({
      digest: z.string().regex(/^0x[0-9a-fA-F]{64}$/),
      signature: z.string().regex(/^0x[0-9a-fA-F]+$/),
      signedBy: z.string().regex(/^0x[0-9a-fA-F]{40}$/),
    }),
  }),
  output: autoTopUpViewSchema,
  samples: [
    {
      verdict: 'accept',
      input: {
        owner: OWNER,
        symbol: 'BTC-PERP',
        actionKey: `auto-top-up-agent:${OWNER}:0x2222222222222222222222222222222222222222`,
        signature: { digest: `0x${'ab'.repeat(32)}`, signature: `0x${'cd'.repeat(65)}`, signedBy: OWNER },
      },
    },
    { verdict: 'refuse', input: { owner: OWNER, symbol: 'BTC-PERP', actionKey: 'a', signature: { digest: '0x1' } } },
    { verdict: 'refuse', input: {} },
  ],
});

export const AUTO_TOP_UP_OFF = defineProcedure({
  ...base,
  name: 'trade.autoTopUp.off',
  kind: 'mutation',
  path: 'autoTopUp.off',
  access: WRITE,
  refusals: refuse({ ...COMMON }),
  input: z.object({ owner, symbol }),
  output: autoTopUpViewSchema,
  samples: [
    { verdict: 'accept', input: { owner: OWNER, symbol: 'BTC-PERP' } },
    { verdict: 'refuse', input: { owner: OWNER } },
    { verdict: 'refuse', input: {} },
  ],
});
