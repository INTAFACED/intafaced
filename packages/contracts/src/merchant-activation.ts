import { z } from 'zod';

export const MERCHANT_ACCOUNT_STATUSES = ['pending', 'active', 'suspended', 'closed'] as const;
export const merchantAccountStatusSchema = z.enum(MERCHANT_ACCOUNT_STATUSES);

export const MERCHANT_ACTIVATION_UNCONFIRMED_REASONS = ['no_activation_record', 'not_active'] as const;

export const merchantActivationSchema = z.discriminatedUnion('activation', [
  z
    .object({
      activation: z.literal('confirmed'),
      status: z.literal('active'),
      activatedAt: z.string().datetime({ offset: true }),
    })
    .strict(),
  z
    .object({
      activation: z.literal('unconfirmed'),
      status: merchantAccountStatusSchema,
      activatedAt: z.null(),
      reason: z.enum(MERCHANT_ACTIVATION_UNCONFIRMED_REASONS),
    })
    .strict(),
]);
export type MerchantActivation = z.infer<typeof merchantActivationSchema>;
