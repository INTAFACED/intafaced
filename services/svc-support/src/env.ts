import { z } from 'zod';
import { edgeEnvSchema, internalServiceEnvSchema, loadEnv, s2sEnvSchema, serviceEnvSchema } from '@intafaced/config';
import { supportCustomerSeesEnv } from './customer-sees-env.js';

const schema = serviceEnvSchema
  .merge(edgeEnvSchema)
  .merge(internalServiceEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      HTTP_PORT: z.coerce.number().int().positive().default(4017),
      IDENTITY_URL: z.string().url().default('http://localhost:4002'),
      TRADE_URL: z.string().url().optional(),
      SUPPORT_ALL_GROUPS_ROLES: z
        .string()
        .optional()
        .transform((v) =>
          (v ?? '')
            .split(',')
            .map((r) => r.trim())
            .filter(Boolean),
        )
        .pipe(z.array(z.enum(['agent', 'lead']))),
      /** How many comments a requester may add to one request (SP-api-01). Blank is an owner value left unset: a requester's comment refuses support.comment_cap_unset. Operators are not capped. Never defaulted. */
      SUPPORT_COMMENT_CAP: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      /** How many check attempts one request may take at the balance disclosure gate (RC-support-public-01). Blank is an owner value left unset: every check refuses support.verification_attempts_unset. Never defaulted. */
      SUPPORT_VERIFICATION_ATTEMPTS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      SUPPORT_CUSTOMER_SEES: supportCustomerSeesEnv,
      /** The name of the desk group fraud reports go to (SP-tickets-01). Blank refuses every fraud report with support.fraud_route_unset; a name the desk has no group for refuses support.fraud_route_missing. Never defaulted. */
      SUPPORT_FRAUD_GROUP: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).max(80).optional()),
      /** The guest path (SP-tickets-01). The link lifetime, the per-address rate and its window, how long a guest's address is kept, and the key (32 bytes as hex) that seals it. Each blank refuses every guest request by name (support.guest_link_ttl_unset, support.guest_rate_limit_unset, support.guest_retention_unset, support.guest_address_key_unset). Never defaulted. */
      SUPPORT_GUEST_LINK_TTL_MINUTES: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      SUPPORT_GUEST_RATE_LIMIT: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      SUPPORT_GUEST_RATE_WINDOW_SECONDS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      SUPPORT_GUEST_RETENTION_DAYS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      SUPPORT_GUEST_ADDRESS_KEY: z.preprocess(
        (v) => (v === '' ? undefined : v),
        z
          .string()
          .regex(/^[0-9a-fA-F]{64}$/)
          .optional(),
      ),
      NOTIFY_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
      NOTIFY_SUPPORT_SERVICE_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(32).optional()),
      SUPPORT_PUBLIC_ORIGIN: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
      SUPPORT_OFFICIAL_CHANNELS: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(2).optional()),
    }),
  );

export type SupportEnv = z.infer<typeof schema>;
export const env: SupportEnv = loadEnv(schema);
