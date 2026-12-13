import { z } from 'zod';
import { statusComponentIdSchema } from './status-page.js';

export const STATUS_SUBSCRIPTION_ERROR_CODES = [
  'status.challenge_unset',
  'status.challenge_failed',
  'status.rate_limit_unset',
  'status.rate_limited',
  'status.webhook_target_refused',
  'status.subscriber_unknown',
  'status.subscription_link_invalid',
  'status.component_unknown',
] as const;
export type StatusSubscriptionErrorCode = (typeof STATUS_SUBSCRIPTION_ERROR_CODES)[number];

export const STATUS_SUBSCRIBER_STATES = ['unconfirmed', 'active', 'unsubscribed'] as const;
export type StatusSubscriberState = (typeof STATUS_SUBSCRIBER_STATES)[number];

export const STATUS_NOT_CONNECTED = ['vendor.email', 'vendor.sms', 'vendor.push'] as const;

export const STATUS_CHALLENGE_BITS_MAX = 32;
export const STATUS_SUBSCRIBE_RATE_MAX = 1000;

export const statusSubscriptionPolicySchema = z
  .object({
    email: z.enum(STATUS_NOT_CONNECTED).nullable(),
    sms: z.literal('vendor.sms'),
    push: z.literal('vendor.push'),
    challengeBits: z.number().int().nullable(),
    rateLimitSet: z.boolean(),
  })
  .strict();
export type StatusSubscriptionPolicy = z.infer<typeof statusSubscriptionPolicySchema>;

export const statusChallengeSchema = z.object({ token: z.string().min(1).max(400), bits: z.number().int().min(1) }).strict();
export type StatusChallenge = z.infer<typeof statusChallengeSchema>;

const nonce = z.string().regex(/^[0-9a-z]{1,32}$/);
const email = z.string().trim().toLowerCase().email().max(254);

export const statusSubscribeInputSchema = z
  .object({
    email,
    componentIds: z.array(statusComponentIdSchema).max(100).nullable(),
    challenge: z.object({ token: z.string().min(1).max(400), nonce }).strict(),
  })
  .strict();
export type StatusSubscribeInput = z.infer<typeof statusSubscribeInputSchema>;

export const statusSubscribeResultSchema = z
  .object({
    state: z.literal('confirmation_sent').or(z.literal('confirmation_pending')),
    notConnected: z.enum(STATUS_NOT_CONNECTED).nullable(),
  })
  .strict();
export type StatusSubscribeResult = z.infer<typeof statusSubscribeResultSchema>;

export const statusLinkInputSchema = z.object({ token: z.string().min(1).max(400) }).strict();

export const statusSubscriptionSchema = z
  .object({
    state: z.enum(STATUS_SUBSCRIBER_STATES),
    email: z.string(),
    componentIds: z.array(z.string()).nullable(),
    webhookUrl: z.string().nullable(),
  })
  .strict();
export type StatusSubscription = z.infer<typeof statusSubscriptionSchema>;

export const statusSubscriptionUpdateInputSchema = z
  .object({
    token: z.string().min(1).max(400),
    componentIds: z.array(statusComponentIdSchema).max(100).nullable(),
    webhookUrl: z.string().trim().url().max(500).nullable(),
  })
  .strict();
export type StatusSubscriptionUpdateInput = z.infer<typeof statusSubscriptionUpdateInputSchema>;

export function statusChallengeMet(digest: Uint8Array, bits: number): boolean {
  let left = bits;
  for (const byte of digest) {
    if (left <= 0) return true;
    if (left >= 8) {
      if (byte !== 0) return false;
      left -= 8;
    } else return byte >> (8 - left) === 0;
  }
  return left <= 0;
}

export const statusChallengeText = (token: string, nonce: string): string => `${token}:${nonce}`;
