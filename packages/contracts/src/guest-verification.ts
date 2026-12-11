import { z } from 'zod';
import type { ServiceName } from './service-keys.js';
import type { Context } from './trpc.js';
import { guestReceiptEvidence } from './guest-notifications.js';

export const GUEST_VERIFICATION_PROCEDURES = {
  send: 'guestVerification.send',
  get: 'guestVerification.get',
  erase: 'guestVerification.erase',
} as const;

export const GUEST_VERIFICATION_CALLERS: readonly ServiceName[] = ['svc-support'];

const guestRequestId = z.string().guid();
const timestamp = z.string().datetime({ offset: true });

export const GUEST_VERIFICATION_KEY = /^support:guest-verify:([0-9a-fA-F-]{36}):([1-9][0-9]{0,3})$/;
export const GUEST_VERIFICATION_ORDINAL_MAX = 9999;

export function guestVerificationKey(requestId: string, ordinal: number): string {
  if (!Number.isInteger(ordinal) || ordinal < 1 || ordinal > GUEST_VERIFICATION_ORDINAL_MAX)
    throw new RangeError(`a guest verification ordinal is a whole number from 1 to ${GUEST_VERIFICATION_ORDINAL_MAX}`);
  return `support:guest-verify:${requestId}:${ordinal}`;
}

export const GUEST_VERIFICATION_LINK_MAX = 2048;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

export function guestVerificationLinkProblem(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return 'the link is not a web address';
  }
  if (url.username !== '' || url.password !== '') return 'the link carries a user part';
  if (url.protocol === 'https:') return null;
  if (url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname)) return null;
  return 'the link is https, or http on this machine only';
}

export function guestVerificationLinkMatches(link: string, origin: string | null | undefined): boolean {
  if (!origin) return false;
  try {
    return new URL(link).origin === new URL(origin).origin;
  } catch {
    return false;
  }
}

export const guestVerificationSendInputSchema = z
  .object({
    businessKey: z.string().regex(GUEST_VERIFICATION_KEY),
    guestRequestId,
    recipientEmail: z.string().email().max(320),
    link: z.string().max(GUEST_VERIFICATION_LINK_MAX),
    tokenId: z.string().regex(/^[A-Za-z0-9_-]{8,128}$/),
    expiresAt: timestamp,
  })
  .strict()
  .superRefine((value, ctx) => {
    const key = GUEST_VERIFICATION_KEY.exec(value.businessKey);
    if (key && key[1]!.toLowerCase() !== value.guestRequestId.toLowerCase())
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['businessKey'], message: 'the key names another request' });
    const problem = guestVerificationLinkProblem(value.link);
    if (problem) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['link'], message: problem });
  });
export type GuestVerificationSendInput = z.infer<typeof guestVerificationSendInputSchema>;

export const guestVerificationGetInputSchema = z.object({ businessKey: z.string().regex(GUEST_VERIFICATION_KEY) }).strict();
export type GuestVerificationGetInput = z.infer<typeof guestVerificationGetInputSchema>;

export const guestVerificationEraseInputSchema = z.object({ guestRequestId }).strict();
export type GuestVerificationEraseInput = z.infer<typeof guestVerificationEraseInputSchema>;
export const guestVerificationEraseReceiptSchema = z
  .object({
    guestRequestId,
    erasedCount: z.number().int().safe().nonnegative(),
    erasedAt: timestamp,
  })
  .strict();
export type GuestVerificationEraseReceipt = z.infer<typeof guestVerificationEraseReceiptSchema>;

export const guestVerificationCodeSchema = z.enum([
  'guest.notification_unconfigured',
  'guest.configuration_unverified',
  'guest.request_conflict',
  'guest.gateway_refused',
  'guest.acceptance_unknown',
  'guest.storage_unavailable',
  'guest.address_rate_limited',
  'guest.delivery_in_progress',
  'guest.link_origin_unset',
  'guest.link_origin_mismatch',
  'guest.link_expired',
  'guest.request_erased',
]);
export type GuestVerificationCode = z.infer<typeof guestVerificationCodeSchema>;

export const guestVerificationReceiptSchema = z
  .object({
    notificationId: z.string().guid(),
    businessKey: z.string().regex(GUEST_VERIFICATION_KEY),
    status: z.enum(['queued', 'attempting', 'accepted', 'refused', 'unresolved']),
    attemptedAt: timestamp.nullable(),
    acceptedAt: timestamp.nullable(),
    code: guestVerificationCodeSchema.nullable(),
    reference: z.string().max(256).nullable(),
  })
  .strict()
  .superRefine(guestReceiptEvidence);
export type GuestVerificationReceipt = z.infer<typeof guestVerificationReceiptSchema>;

export interface GuestVerificationContract {
  send(context: Context, input: GuestVerificationSendInput): Promise<GuestVerificationReceipt>;
  get(context: Context, input: GuestVerificationGetInput): Promise<GuestVerificationReceipt | null>;
  erase(context: Context, input: GuestVerificationEraseInput): Promise<GuestVerificationEraseReceipt>;
}
