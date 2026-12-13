import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';
import { SUPPORT_DISCLOSURE_KINDS } from './support-verification-checks.js';

export const SUPPORT_READ_GRANT_MIN_SECONDS = 30;
export const SUPPORT_READ_GRANT_MAX_SECONDS = 604_800;
export const SUPPORT_READ_LIST_MAX = 200;
export const SUPPORT_READ_DESTINATIONS_MAX = 50;

const ticketId = z.string().guid();
const at = z.string().datetime({ offset: true });

export const supportGrantReadInputSchema = z
  .object({
    ticketId,
    seconds: z.number().int().min(SUPPORT_READ_GRANT_MIN_SECONDS).max(SUPPORT_READ_GRANT_MAX_SECONDS),
  })
  .strict();
export type SupportGrantReadInput = z.infer<typeof supportGrantReadInputSchema>;

export const supportReadGrantSchema = z
  .object({
    ticketId,
    grantedAt: at,
    expiresAt: at,
    active: z.boolean(),
  })
  .strict();
export type SupportReadGrant = z.infer<typeof supportReadGrantSchema>;

export const supportReadRowSchema = z
  .object({
    kind: z.enum(SUPPORT_DISCLOSURE_KINDS),
    readBy: z.string().min(1).max(128),
    readAt: at,
  })
  .strict();
export type SupportReadRow = z.infer<typeof supportReadRowSchema>;

export const supportReadAccessSchema = z
  .object({
    ticketId,
    grant: supportReadGrantSchema.nullable(),
    reads: z.array(supportReadRowSchema).max(SUPPORT_READ_LIST_MAX),
  })
  .strict();
export type SupportReadAccess = z.infer<typeof supportReadAccessSchema>;

const amount = z.string().regex(/^\d+(\.\d{1,18})?$/, 'amounts are decimal strings with at most 18 decimal places');
const assetBalance = z.object({ free: amount, used: amount, total: amount }).strict();
export const supportCustomerBalancesSchema = z.record(z.string().min(1).max(32), assetBalance);
export type SupportCustomerBalances = z.infer<typeof supportCustomerBalancesSchema>;

export const supportWithdrawalIdSchema = z.string().min(3).max(200);

export const supportWithdrawalDestinationSchema = z
  .object({
    withdrawalId: supportWithdrawalIdSchema,
    destination: z.object({ kind: z.string().min(1).max(64), ref: z.string().min(1).max(512) }).strict(),
  })
  .strict();
export type SupportWithdrawalDestination = z.infer<typeof supportWithdrawalDestinationSchema>;

export const supportDisclosureSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('balance'), readAt: at, grantExpiresAt: at, balances: supportCustomerBalancesSchema }).strict(),
  z
    .object({
      kind: z.literal('destination'),
      readAt: at,
      grantExpiresAt: at,
      withdrawals: z.array(supportWithdrawalDestinationSchema).max(SUPPORT_READ_DESTINATIONS_MAX),
    })
    .strict(),
]);
export type SupportDisclosure = z.infer<typeof supportDisclosureSchema>;

const TICKET = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;
const OWN: Refusals = Object.freeze({ 'support.not_found': 'NOT_FOUND', 'support.ticket_closed': 'PRECONDITION_FAILED' });

export const SUPPORT_GRANT_READ = defineProcedure({
  ...base,
  name: 'support.grantRead',
  kind: 'mutation',
  path: 'grantRead',
  access: { caller: 'scope', scope: 'support:write' },
  refusals: OWN,
  input: supportGrantReadInputSchema,
  output: supportReadGrantSchema,
  samples: [
    { verdict: 'accept', input: { ticketId: TICKET, seconds: 600 } },
    { verdict: 'refuse', input: { ticketId: TICKET, seconds: 5 } },
    { verdict: 'refuse', input: { ticketId: TICKET, seconds: 600, userId: USER } },
  ],
});

export const SUPPORT_READ_ACCESS = defineProcedure({
  ...base,
  name: 'support.readAccess',
  kind: 'query',
  path: 'readAccess',
  access: { caller: 'scope', scope: 'support:read' },
  refusals: Object.freeze({ 'support.not_found': 'NOT_FOUND' }),
  input: z.object({ ticketId }).strict(),
  output: supportReadAccessSchema,
  samples: [
    { verdict: 'accept', input: { ticketId: TICKET } },
    { verdict: 'refuse', input: { ticketId: TICKET, userId: USER } },
  ],
});

const doorRefusals = (service: 'trade' | 'pay'): Refusals =>
  Object.freeze({
    [`${service}.unauthenticated`]: 'UNAUTHORIZED',
    [`${service}.support_read_forbidden`]: 'FORBIDDEN',
    [`${service}.support_read_input`]: 'BAD_REQUEST',
    [`${service}.support_read_unavailable`]: 'SERVICE_UNAVAILABLE',
  });

export const SUPPORT_CUSTOMER_BALANCE_READ = defineProcedure({
  name: 'trade.support.customerBalance',
  service: 'svc-trade',
  transport: 'http',
  method: 'POST',
  path: '/internal/support/customer-balance',
  access: { caller: 'service', callers: ['svc-support'] },
  refusals: doorRefusals('trade'),
  input: z.object({ userId: z.string().guid() }).strict(),
  output: z.object({ balances: supportCustomerBalancesSchema }).strict(),
  samples: [
    { verdict: 'accept', input: { userId: USER } },
    { verdict: 'refuse', input: { userId: 'someone' } },
  ],
});

export const SUPPORT_WITHDRAWAL_DESTINATIONS_READ = defineProcedure({
  name: 'pay.support.withdrawalDestinations',
  service: 'svc-pay',
  transport: 'http',
  method: 'POST',
  path: '/internal/support/withdrawal-destinations',
  access: { caller: 'service', callers: ['svc-support'] },
  refusals: doorRefusals('pay'),
  input: z
    .object({
      userId: z.string().min(1).max(128),
      withdrawalIds: z.array(z.string().guid()).min(1).max(SUPPORT_READ_DESTINATIONS_MAX),
    })
    .strict(),
  output: z
    .object({
      withdrawals: z
        .array(supportWithdrawalDestinationSchema.extend({ withdrawalId: z.string().guid() }))
        .max(SUPPORT_READ_DESTINATIONS_MAX),
    })
    .strict(),
  samples: [
    { verdict: 'accept', input: { userId: USER, withdrawalIds: [TICKET] } },
    { verdict: 'refuse', input: { userId: USER, withdrawalIds: [] } },
  ],
});

export const SUPPORT_VENUE_WITHDRAWALS_READ = defineProcedure({
  name: 'trade.support.venueWithdrawals',
  service: 'svc-trade',
  transport: 'http',
  method: 'POST',
  path: '/internal/support/venue-withdrawals',
  access: { caller: 'service', callers: ['svc-support'] },
  refusals: doorRefusals('trade'),
  input: z
    .object({
      userId: z.string().guid(),
      withdrawalIds: z.array(supportWithdrawalIdSchema).min(1).max(SUPPORT_READ_DESTINATIONS_MAX),
    })
    .strict(),
  output: z.object({ withdrawals: z.array(supportWithdrawalDestinationSchema).max(SUPPORT_READ_DESTINATIONS_MAX) }).strict(),
  samples: [
    { verdict: 'accept', input: { userId: USER, withdrawalIds: ['withdraw:0xabc:draft1'] } },
    { verdict: 'refuse', input: { userId: USER, withdrawalIds: [] } },
  ],
});

export const SUPPORT_VENUE_LINK_KINDS = ['order', 'deposit'] as const;

export const supportVenueLinkSchema = z
  .object({
    recordId: supportWithdrawalIdSchema,
    unresolved: z.boolean(),
  })
  .strict();
export type SupportVenueLink = z.infer<typeof supportVenueLinkSchema>;

export const SUPPORT_VENUE_LINKS_READ = defineProcedure({
  name: 'trade.support.venueLinks',
  service: 'svc-trade',
  transport: 'http',
  method: 'POST',
  path: '/internal/support/venue-links',
  access: { caller: 'service', callers: ['svc-support'] },
  refusals: doorRefusals('trade'),
  input: z
    .object({
      userId: z.string().guid(),
      kind: z.enum(SUPPORT_VENUE_LINK_KINDS),
      recordIds: z.array(supportWithdrawalIdSchema).min(1).max(SUPPORT_READ_DESTINATIONS_MAX),
    })
    .strict(),
  output: z.object({ records: z.array(supportVenueLinkSchema).max(SUPPORT_READ_DESTINATIONS_MAX) }).strict(),
  samples: [
    { verdict: 'accept', input: { userId: USER, kind: 'order', recordIds: ['order:0xabc:jsp:1'] } },
    { verdict: 'accept', input: { userId: USER, kind: 'deposit', recordIds: ['42161:0xabc:0'] } },
    { verdict: 'refuse', input: { userId: USER, kind: 'withdrawal', recordIds: ['withdraw:0xabc:draft1'] } },
    { verdict: 'refuse', input: { userId: USER, kind: 'order', recordIds: [] } },
  ],
});

export const SUPPORT_LINKED_KINDS = ['order', 'withdrawal', 'deposit'] as const;

export const supportLinkedFactsSchema = z
  .object({
    at: at.nullable(),
    state: z.enum(['done', 'part_done', 'open', 'stopped', 'failed', 'unknown']),
    asset: z.string().min(1).max(64),
    amount,
    side: z.enum(['buy', 'sell']).nullable(),
  })
  .strict();
export type SupportLinkedFacts = z.infer<typeof supportLinkedFactsSchema>;

const supportLinkedRecordInputSchema = z.object({ kind: z.enum(SUPPORT_LINKED_KINDS), recordId: supportWithdrawalIdSchema }).strict();
export type SupportLinkedRecordInput = z.infer<typeof supportLinkedRecordInputSchema>;

export const supportLinkedRecordSchema = supportLinkedRecordInputSchema.extend({ facts: supportLinkedFactsSchema }).strict();
export type SupportLinkedRecord = z.infer<typeof supportLinkedRecordSchema>;

export const SUPPORT_LINKED_RECORDS_READ = defineProcedure({
  name: 'trade.support.linkedRecords',
  service: 'svc-trade',
  transport: 'http',
  method: 'POST',
  path: '/internal/support/linked-records',
  access: { caller: 'service', callers: ['svc-support'] },
  refusals: doorRefusals('trade'),
  input: z
    .object({ userId: z.string().guid(), records: z.array(supportLinkedRecordInputSchema).min(1).max(SUPPORT_READ_DESTINATIONS_MAX) })
    .strict(),
  output: z.object({ records: z.array(supportLinkedRecordSchema).max(SUPPORT_READ_DESTINATIONS_MAX) }).strict(),
  samples: [
    { verdict: 'accept', input: { userId: USER, records: [{ kind: 'withdrawal', recordId: 'withdraw:0xabc:draft1' }] } },
    { verdict: 'refuse', input: { userId: USER, records: [] } },
  ],
});
