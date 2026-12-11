import { z } from 'zod';
import { defineProcedure, type Refusals } from './procedure.js';

const id = z.string().guid();
const at = z.string().datetime({ offset: true });
const reason = z.string().trim().min(1).max(500);

export const supportAccountFreezeInputSchema = z.object({ userId: id, ticketId: id, operatorId: id, reason }).strict();
export type SupportAccountFreezeInput = z.infer<typeof supportAccountFreezeInputSchema>;

export const supportAccountFreezeResultSchema = z
  .object({
    recordedBy: z.literal('svc-identity'),
    userId: id,
    tradingRestricted: z.literal(true),
    changed: z.boolean(),
    auditId: id,
    recordedAt: at,
  })
  .strict();
export type SupportAccountFreezeResult = z.infer<typeof supportAccountFreezeResultSchema>;

export const supportAccountFreezeRecordSchema = z
  .object({
    id,
    ticketId: id,
    operatorId: id,
    reason,
    restrictionSet: z.boolean(),
    recordedAt: at,
  })
  .strict();
export type SupportAccountFreezeRecord = z.infer<typeof supportAccountFreezeRecordSchema>;

export const supportAccountFreezeRecordsSchema = z
  .object({ recordedBy: z.literal('svc-identity'), records: z.array(supportAccountFreezeRecordSchema).max(50) })
  .strict();
export type SupportAccountFreezeRecords = z.infer<typeof supportAccountFreezeRecordsSchema>;

const TICKET = '11111111-1111-4111-8111-111111111111';
const USER = '22222222-2222-4222-8222-222222222222';
const AGENT = '33333333-3333-4333-8333-333333333333';

const DOOR: Refusals = Object.freeze({
  'identity.unauthenticated': 'UNAUTHORIZED',
  'identity.support_freeze_forbidden': 'FORBIDDEN',
  'identity.support_freeze_input': 'BAD_REQUEST',
  'identity.account_not_found': 'NOT_FOUND',
  'identity.support_freeze_unavailable': 'SERVICE_UNAVAILABLE',
});

export const IDENTITY_SUPPORT_ACCOUNT_FREEZE = defineProcedure({
  name: 'identity.support.accountFreeze',
  service: 'svc-identity',
  transport: 'http',
  method: 'POST',
  path: '/internal/support/account-freeze',
  access: { caller: 'service', callers: ['svc-support'] },
  refusals: DOOR,
  input: supportAccountFreezeInputSchema,
  output: supportAccountFreezeResultSchema,
  samples: [
    { verdict: 'accept', input: { userId: USER, ticketId: TICKET, operatorId: AGENT, reason: 'TEST account taken over' } },
    { verdict: 'refuse', input: { userId: USER, ticketId: TICKET, operatorId: AGENT, reason: '' } },
  ],
});

export const IDENTITY_SUPPORT_ACCOUNT_FREEZE_RECORDS = defineProcedure({
  name: 'identity.support.accountFreezeRecords',
  service: 'svc-identity',
  transport: 'http',
  method: 'POST',
  path: '/internal/support/account-freeze/records',
  access: { caller: 'service', callers: ['svc-support'] },
  refusals: DOOR,
  input: z.object({ userId: id, ticketId: id }).strict(),
  output: supportAccountFreezeRecordsSchema,
  samples: [
    { verdict: 'accept', input: { userId: USER, ticketId: TICKET } },
    { verdict: 'refuse', input: { userId: USER } },
  ],
});

const base = { service: 'svc-support', module: 'support', transport: 'trpc' } as const;
const DESK = { caller: 'scope', scope: 'support:ops' } as const;

export const SUPPORT_ACCOUNT_FREEZE_UNAVAILABLE = 'support.account_freeze_unavailable' as const;

export const SUPPORT_REQUEST_ACCOUNT_FREEZE = defineProcedure({
  ...base,
  name: 'support.requestAccountFreeze',
  kind: 'mutation',
  path: 'requestAccountFreeze',
  access: DESK,
  refusals: Object.freeze({
    'support.not_found': 'NOT_FOUND',
    'support.ticket_closed': 'PRECONDITION_FAILED',
    [SUPPORT_ACCOUNT_FREEZE_UNAVAILABLE]: 'PRECONDITION_FAILED',
  }),
  input: z.object({ ticketId: id, reason }).strict(),
  output: supportAccountFreezeResultSchema,
  samples: [
    { verdict: 'accept', input: { ticketId: TICKET, reason: 'TEST account taken over' } },
    { verdict: 'refuse', input: { ticketId: TICKET, reason: 'TEST', userId: USER } },
  ],
});

export const SUPPORT_ACCOUNT_FREEZE_RECORDS = defineProcedure({
  ...base,
  name: 'support.accountFreezeRecords',
  kind: 'query',
  path: 'accountFreezeRecords',
  access: DESK,
  refusals: Object.freeze({ 'support.not_found': 'NOT_FOUND', [SUPPORT_ACCOUNT_FREEZE_UNAVAILABLE]: 'PRECONDITION_FAILED' }),
  input: z.object({ ticketId: id }).strict(),
  output: supportAccountFreezeRecordsSchema,
  samples: [
    { verdict: 'accept', input: { ticketId: TICKET } },
    { verdict: 'refuse', input: { ticketId: TICKET, userId: USER } },
  ],
});
