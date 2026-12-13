import { z } from 'zod';
import { supportCommentSchema, supportTicketSchema } from './support.js';

export const SUPPORT_GUEST_RATE_LIMIT_UNSET = 'support.guest_rate_limit_unset';
export const SUPPORT_GUEST_RATE_LIMITED = 'support.guest_rate_limited';
export const SUPPORT_GUEST_LINK_TTL_UNSET = 'support.guest_link_ttl_unset';
export const SUPPORT_GUEST_LINK_EXPIRED = 'support.guest_link_expired';
export const SUPPORT_GUEST_RETENTION_UNSET = 'support.guest_retention_unset';
export const SUPPORT_GUEST_ADDRESS_KEY_UNSET = 'support.guest_address_key_unset';
export const SUPPORT_GUEST_LINK_INVALID = 'support.guest_link_invalid';
export const SUPPORT_GUEST_DELIVERY_UNKNOWN = 'support.guest_delivery_unknown';

export const supportGuestTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{16,64}\.[A-Za-z0-9_-]{32,128}$/);

export const supportGuestCreateInputSchema = z
  .object({
    email: z.string().trim().email().max(320),
    category: z.string().min(1).max(64),
    subject: z.string().min(1).max(200),
    body: z.string().min(1).max(10_000),
    clientRequestId: z.string().min(1).max(200),
  })
  .strict();
export type SupportGuestCreateInput = z.infer<typeof supportGuestCreateInputSchema>;

export const supportGuestCreateResultSchema = z
  .object({
    guestRequestId: z.string().guid(),
    state: z.literal('check_email'),
    linkExpiresAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type SupportGuestCreateResult = z.infer<typeof supportGuestCreateResultSchema>;

export const supportGuestVerifyInputSchema = z.object({ token: supportGuestTokenSchema }).strict();
export type SupportGuestVerifyInput = z.infer<typeof supportGuestVerifyInputSchema>;

export const supportGuestVerifyResultSchema = z
  .object({
    ticketId: z.string().guid(),
    access: supportGuestTokenSchema,
    accessExpiresAt: z.string().datetime({ offset: true }),
  })
  .strict();
export type SupportGuestVerifyResult = z.infer<typeof supportGuestVerifyResultSchema>;

export const supportGuestThreadInputSchema = z
  .object({ access: supportGuestTokenSchema, limit: z.number().int().positive().max(500) })
  .strict();
export type SupportGuestThreadInput = z.infer<typeof supportGuestThreadInputSchema>;

export const supportGuestThreadSchema = z
  .object({
    ticket: supportTicketSchema,
    comments: z.array(supportCommentSchema),
  })
  .strict();
export type SupportGuestThread = z.infer<typeof supportGuestThreadSchema>;

export const supportGuestReplyInputSchema = z
  .object({
    access: supportGuestTokenSchema,
    body: z.string().min(1).max(10_000),
    clientRequestId: z.string().min(1).max(200),
  })
  .strict();
export type SupportGuestReplyInput = z.infer<typeof supportGuestReplyInputSchema>;
export const supportGuestReplyResultSchema = supportCommentSchema;

export const SUPPORT_GUEST_VERIFY_PATH = '/support/guest/verify';
export const SUPPORT_GUEST_REQUEST_PATH = '/support/guest/request';
