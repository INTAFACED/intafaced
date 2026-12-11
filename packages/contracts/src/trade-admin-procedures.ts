import { z } from 'zod';
import { defineProcedure, NO_INPUT } from './procedure.js';
import { deskAuditAnswer, deskConnectionAnswer, deskConnectionsAnswer, deskQuarantineAnswer } from './trade-call-schemas.js';
import { supportTradeOrderSchema } from './support-trade-summary.js';

const base = { service: 'svc-trade', module: 'trade', transport: 'trpc' } as const;

export const TRADE_ADMIN_AGENT_DESK_CONNECTIONS = defineProcedure({
  ...base,
  name: 'trade.admin.agentDesk.connections',
  kind: 'query',
  path: 'admin.agentDesk.connections',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {},
  input: NO_INPUT,
  output: deskConnectionsAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_ADMIN_AGENT_DESK_AUDIT = defineProcedure({
  ...base,
  name: 'trade.admin.agentDesk.audit',
  kind: 'query',
  path: 'admin.agentDesk.audit',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {},
  input: NO_INPUT,
  output: deskAuditAnswer,
  samples: [{ verdict: 'accept' }],
});

export const TRADE_ADMIN_AGENT_DESK_CONNECTION = defineProcedure({
  ...base,
  name: 'trade.admin.agentDesk.connection',
  kind: 'query',
  path: 'admin.agentDesk.connection',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {},
  input: z.object({ keyId: z.string().max(64) }).strict(),
  output: deskConnectionAnswer,
  samples: [
    { verdict: 'accept', input: { keyId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

export const TRADE_ADMIN_AGENT_DESK_QUARANTINE = defineProcedure({
  ...base,
  name: 'trade.admin.agentDesk.quarantine',
  kind: 'mutation',
  path: 'admin.agentDesk.quarantine',
  access: { caller: 'scope', scope: 'admin:write' },
  refusals: {},
  input: z.object({ keyId: z.string().max(64), reason: z.string().max(600), requestId: z.string().max(256) }).strict(),
  output: deskQuarantineAnswer,
  samples: [
    { verdict: 'accept', input: { keyId: 'USDC', reason: 'USDC', requestId: 'USDC' } },
    { verdict: 'refuse', input: 42 },
  ],
});

const venueMarginSample = z.object({
  asOf: z.string().datetime(),
  asset: z.string(),
  equity: z.string(),
  maintenanceMargin: z.string(),
  marginRatio: z.union([z.object({ known: z.literal(true), value: z.string() }), z.object({ known: z.literal(false) })]),
  crossState: z.enum(['healthy', 'margin_call']).nullable(),
});

export const TRADE_ADMIN_VENUE_ACCOUNTS_GET = defineProcedure({
  ...base,
  name: 'trade.admin.venueAccounts.get',
  kind: 'query',
  path: 'admin.venueAccounts.get',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {},
  input: z.object({ userId: z.string().guid() }).strict(),
  output: z.object({
    userId: z.string(),
    venueId: z.string(),
    source: z.string(),
    accounts: z.array(
      z.object({
        owner: z.string(),
        subAccount: z.string().nullable(),
        now: venueMarginSample.nullable(),
        history: z.array(venueMarginSample),
      }),
    ),
    auditId: z.string(),
  }),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111' } },
    { verdict: 'refuse', input: 42 },
  ],
});

const venueCustomerOrder = z.object({
  owner: z.string(),
  subAccount: z.string().nullable(),
  venueClientOrderId: z.string().nullable(),
  venueOrderId: z.string().nullable(),
  symbol: z.string(),
  side: z.enum(['buy', 'sell']),
  type: z.string(),
  status: z.string(),
  amount: z.string(),
  filled: z.string(),
  price: z.string(),
  averagePrice: z.string().nullable(),
  placedAt: z.string().datetime(),
});

export const TRADE_ADMIN_VENUE_ACCOUNTS_ORDERS = defineProcedure({
  ...base,
  name: 'trade.admin.venueAccounts.orders',
  kind: 'query',
  path: 'admin.venueAccounts.orders',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {},
  input: z.object({ userId: z.string().guid(), limit: z.number().int().min(1).max(200) }).strict(),
  output: z.object({
    userId: z.string(),
    venueId: z.string(),
    source: z.string(),
    asOf: z.string().datetime().nullable(),
    orders: z.array(venueCustomerOrder),
    truncated: z.boolean(),
    auditId: z.string(),
  }),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', limit: 200 } },
    { verdict: 'refuse', input: { userId: '11111111-1111-4111-8111-111111111111' } },
  ],
});

export const TRADE_ADMIN_CUSTOMER_ORDERS = defineProcedure({
  ...base,
  name: 'trade.admin.customerOrders',
  kind: 'query',
  path: 'admin.customerOrders',
  access: { caller: 'scope', scope: 'admin:read' },
  refusals: {},
  input: z.object({ userId: z.string().guid(), limit: z.number().int().min(1).max(200) }).strict(),
  output: z.object({ userId: z.string(), readAt: z.string(), orders: z.array(supportTradeOrderSchema), truncated: z.boolean() }).strict(),
  samples: [
    { verdict: 'accept', input: { userId: '11111111-1111-4111-8111-111111111111', limit: 200 } },
    { verdict: 'refuse', input: 42 },
  ],
});
