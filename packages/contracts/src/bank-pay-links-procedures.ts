import { z } from 'zod';
import { assetIdSchema } from './asset-id.js';
import { amountString } from './bank-earn-procedures.js';
import { stepUpApprovalField } from './bank-cards-procedures.js';
import { defineProcedure, type Refusals, type RefusalStatus } from './procedure.js';

export const PAY_LINK_KINDS = ['personal', 'one_time'] as const;
export const PAY_LINK_STATES = ['active', 'revoked', 'expired', 'spent'] as const;

const linkId = z.string().regex(/^[a-z2-7]{20}$/);
const clientKey = z
  .string()
  .min(8)
  .max(64)
  .regex(/^[A-Za-z0-9._:-]+$/);
const note = z.string().max(140);

export const payLinkSchema = z.object({
  linkId: z.string(),
  kind: z.enum(PAY_LINK_KINDS),
  state: z.enum(PAY_LINK_STATES),
  assetId: assetIdSchema.nullable(),
  amount: amountString.nullable(),
  note: z.string().nullable(),
  expiresAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  revokedAt: z.string().datetime().nullable(),
  paidCount: z.number().int().min(0),
});
export type PayLink = z.output<typeof payLinkSchema>;

export const payLinkResolvedSchema = z.object({
  linkId: z.string(),
  kind: z.enum(PAY_LINK_KINDS),
  payeeUserId: z.string(),
  payeeHandle: z.string(),
  assetId: assetIdSchema.nullable(),
  amount: amountString.nullable(),
  note: z.string().nullable(),
  expiresAt: z.string().datetime().nullable(),
  yours: z.boolean(),
});
export type PayLinkResolved = z.output<typeof payLinkResolvedSchema>;

const STATUS = {
  'bank.pay_link_not_found': 'NOT_FOUND',
  'bank.pay_link_revoked': 'CONFLICT',
  'bank.pay_link_expired': 'CONFLICT',
  'bank.pay_link_spent': 'CONFLICT',
  'bank.pay_link_self': 'BAD_REQUEST',
  'bank.pay_link_amount_fixed': 'BAD_REQUEST',
  'bank.pay_link_amount_unset': 'BAD_REQUEST',
  'bank.pay_link_amount_needs_asset': 'BAD_REQUEST',
  'bank.pay_link_asset_mismatch': 'BAD_REQUEST',
  'bank.pay_link_pay_id_unset': 'BAD_REQUEST',
  'bank.pay_link_expiry_past': 'BAD_REQUEST',
  'bank.pay_link_personal_exists': 'CONFLICT',
  'bank.pay_link_conflict': 'CONFLICT',
  'bank.personal_note_invalid': 'BAD_REQUEST',
  'bank.recipient_cannot_receive': 'PRECONDITION_FAILED',
  'bank.recipient_check_unset': 'PRECONDITION_FAILED',
  'bank.recipient_check_unavailable': 'SERVICE_UNAVAILABLE',
  'bank.party_handles_unset': 'PRECONDITION_FAILED',
  'bank.party_handles_unavailable': 'SERVICE_UNAVAILABLE',
} as const satisfies Record<string, RefusalStatus>;
type Code = keyof typeof STATUS;
const refuse = (...codes: Code[]): Refusals => Object.freeze(Object.fromEntries(codes.map((c) => [c, STATUS[c]])));

const LINK_STATE = ['bank.pay_link_not_found', 'bank.pay_link_revoked', 'bank.pay_link_expired', 'bank.pay_link_spent'] as const;

const base = { service: 'svc-bank', module: 'bank', transport: 'trpc' } as const;
const READ = { caller: 'scope', scope: 'bank:read', module: 'bank' } as const;
const WRITE = { caller: 'scope', scope: 'bank:write', module: 'bank' } as const;
const LINK_ID = 'abcdefghijklmnopqrst';
const SPACE_ID = '11111111-1111-4111-8111-111111111111';
const PAY_ID = '22222222-2222-4222-8222-222222222222';

export const BANK_PAY_LINKS_CREATE = defineProcedure({
  ...base,
  name: 'bank.payLinks.create',
  kind: 'mutation',
  path: 'payLinks.create',
  access: WRITE,
  refusals: refuse(
    'bank.pay_link_amount_needs_asset',
    'bank.pay_link_expiry_past',
    'bank.pay_link_personal_exists',
    'bank.pay_link_conflict',
    'bank.personal_note_invalid',
    'bank.recipient_cannot_receive',
    'bank.recipient_check_unset',
    'bank.recipient_check_unavailable',
  ),
  input: z
    .object({
      kind: z.enum(PAY_LINK_KINDS),
      clientKey,
      assetId: assetIdSchema.min(1).max(16).optional(),
      amount: amountString.optional(),
      note: note.optional(),
      expiresAt: z.string().datetime({ offset: true }).optional(),
    })
    .strict(),
  output: payLinkSchema,
  samples: [
    { verdict: 'accept', input: { kind: 'personal', clientKey: 'my-personal-link' } },
    {
      verdict: 'accept',
      input: { kind: 'one_time', clientKey: 'dinner-2026-12-20', assetId: 'USDT', amount: '12.5', note: 'Dinner' },
    },
    { verdict: 'refuse', input: { kind: 'forever', clientKey: 'my-personal-link' } },
    { verdict: 'refuse', input: { kind: 'one_time', clientKey: 'short' } },
    { verdict: 'refuse', input: { kind: 'one_time', clientKey: 'dinner-2026-12-20', amount: '-1' } },
  ],
});

export const BANK_PAY_LINKS_LIST = defineProcedure({
  ...base,
  name: 'bank.payLinks.list',
  kind: 'query',
  path: 'payLinks.list',
  access: READ,
  refusals: {},
  input: z.object({ limit: z.number().int().min(1).max(100) }).strict(),
  output: z.array(payLinkSchema),
  samples: [
    { verdict: 'accept', input: { limit: 20 } },
    { verdict: 'refuse', input: { limit: 0 } },
    { verdict: 'refuse', input: {} },
  ],
});

export const BANK_PAY_LINKS_REVOKE = defineProcedure({
  ...base,
  name: 'bank.payLinks.revoke',
  kind: 'mutation',
  path: 'payLinks.revoke',
  access: WRITE,
  refusals: refuse('bank.pay_link_not_found'),
  input: z.object({ linkId }).strict(),
  output: payLinkSchema,
  samples: [
    { verdict: 'accept', input: { linkId: LINK_ID } },
    { verdict: 'refuse', input: { linkId: 'ABCDEFGHIJKLMNOPQRST' } },
  ],
});

export const BANK_PAY_LINKS_RESOLVE = defineProcedure({
  ...base,
  name: 'bank.payLinks.resolve',
  kind: 'query',
  path: 'payLinks.resolve',
  access: READ,
  refusals: refuse(...LINK_STATE, 'bank.recipient_cannot_receive', 'bank.party_handles_unset', 'bank.party_handles_unavailable'),
  input: z.object({ linkId }).strict(),
  output: payLinkResolvedSchema,
  samples: [
    { verdict: 'accept', input: { linkId: LINK_ID } },
    { verdict: 'refuse', input: { linkId: 'too-short' } },
  ],
});

export const BANK_PAY_LINKS_PAY = defineProcedure({
  ...base,
  name: 'bank.payLinks.pay',
  kind: 'mutation',
  path: 'payLinks.pay',
  access: WRITE,
  refusals: refuse(
    ...LINK_STATE,
    'bank.pay_link_self',
    'bank.pay_link_amount_fixed',
    'bank.pay_link_amount_unset',
    'bank.pay_link_asset_mismatch',
    'bank.pay_link_pay_id_unset',
    'bank.personal_note_invalid',
  ),
  input: z
    .object({
      linkId,
      fromSpaceId: z.string().guid(),
      payId: z.string().guid().optional(),
      amount: amountString.optional(),
      note: note.optional(),
      stepUpApprovalId: stepUpApprovalField,
    })
    .strict(),
  output: z.object({
    linkId: z.string(),
    transferId: z.string(),
    ledgerTxId: z.string().nullable(),
    partnerMove: z.object({ id: z.string(), label: z.string() }).nullable(),
    amount: amountString,
    note: z.string().nullable(),
    reference: z.string().nullable(),
    requestId: z.string().guid().nullable(),
  }),
  samples: [
    { verdict: 'accept', input: { linkId: LINK_ID, fromSpaceId: SPACE_ID } },
    { verdict: 'accept', input: { linkId: LINK_ID, fromSpaceId: SPACE_ID, payId: PAY_ID, amount: '5', note: 'Thanks' } },
    { verdict: 'refuse', input: { linkId: LINK_ID, fromSpaceId: SPACE_ID, amount: '1e3' } },
    { verdict: 'refuse', input: { linkId: LINK_ID, fromSpaceId: 'not-a-space' } },
  ],
});
