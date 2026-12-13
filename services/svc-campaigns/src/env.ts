import { z } from 'zod';
import {
  baseEnvSchema,
  edgeEnvSchema,
  httpEnvSchema,
  loadEnv,
  natsEnvSchema,
  otelEnvSchema,
  postgresEnvSchema,
  s2sEnvSchema,
} from '@intafaced/config';

const blankAsAbsent = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);

const schema = baseEnvSchema
  .merge(otelEnvSchema)
  .merge(httpEnvSchema)
  .merge(edgeEnvSchema)
  .merge(postgresEnvSchema)
  .merge(natsEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-campaigns'),
      HTTP_PORT: z.coerce.number().int().positive().default(4024),
      CAMPAIGNS_TGE_SCHEDULE_JSON: blankAsAbsent(z.string().optional()),
      CAMPAIGNS_PLATFORM_TIME_ZONE: blankAsAbsent(z.string().optional()),
      CAMPAIGNS_RULE_DEPTH_LIMIT: blankAsAbsent(z.string().optional()),
      CAMPAIGNS_RULE_SIZE_LIMIT: blankAsAbsent(z.string().optional()),
      IDENTITY_URL: blankAsAbsent(z.string().url().optional()),
      INTERNAL_SERVICE_SECRET: blankAsAbsent(z.string().min(32).optional()),
      LEDGER_URL: blankAsAbsent(z.string().url().optional()),
      TRADE_URL: blankAsAbsent(z.string().url().optional()),
      PROTOCOL_URL: blankAsAbsent(z.string().url().optional()),
      CAMPAIGNS_RECONCILE_AFTER_SECONDS: blankAsAbsent(z.coerce.number().int().min(1).max(86_400).optional()),
      CAMPAIGNS_REWARD_CEILING_PER_CAMPAIGN: blankAsAbsent(
        z
          .string()
          .regex(/^(0|[1-9]\d{0,19})(\.\d{1,18})?$/)
          .optional(),
      ),
      CAMPAIGNS_REWARD_CEILING_TOTAL: blankAsAbsent(
        z
          .string()
          .regex(/^(0|[1-9]\d{0,19})(\.\d{1,18})?$/)
          .optional(),
      ),
      CAMPAIGNS_ROLLBACK_WINDOW_SECONDS: blankAsAbsent(z.coerce.number().int().min(1).max(31_536_000).optional()),
      CAMPAIGNS_VOUCHER_ATTEMPTS_PER_ACCOUNT: blankAsAbsent(z.coerce.number().int().min(1).max(1_000_000).optional()),
      CAMPAIGNS_VOUCHER_ATTEMPTS_PER_ADDRESS: blankAsAbsent(z.coerce.number().int().min(1).max(1_000_000).optional()),
      CAMPAIGNS_VOUCHER_ATTEMPT_WINDOW_SECONDS: blankAsAbsent(z.coerce.number().int().min(1).max(31_536_000).optional()),
      CAMPAIGNS_CODE_BATCH_MAX: blankAsAbsent(z.coerce.number().int().min(1).max(20_000).optional()),
      CAMPAIGNS_EXPORT_LINK_SECONDS: blankAsAbsent(z.coerce.number().int().min(1).max(604_800).optional()),
      CAMPAIGNS_ALERT_BUDGET_LEFT_PERCENT: blankAsAbsent(z.coerce.number().int().min(1).max(99).optional()),
      CAMPAIGNS_ALERT_REDEMPTIONS_PER_HOUR: blankAsAbsent(z.coerce.number().int().min(1).max(10_000_000).optional()),
      CAMPAIGNS_REWARD_PAY_WALLET: blankAsAbsent(
        z
          .string()
          .regex(/^[a-z0-9][a-z0-9_-]*:[a-z0-9][a-z0-9_-]*=0x[0-9a-fA-F]{40}$/)
          .optional(),
      ),
      CAMPAIGNS_REWARD_PAY_INTERVAL_MS: blankAsAbsent(z.coerce.number().int().min(1_000).max(86_400_000).optional()),
      CAMPAIGNS_TEST_CHAIN_RPC_URL: blankAsAbsent(z.string().url().optional()),
      CAMPAIGNS_TEST_CHAIN_TOKEN: blankAsAbsent(
        z
          .string()
          .regex(/^0x[0-9a-fA-F]{40}$/)
          .optional(),
      ),
      CAMPAIGNS_TEST_CHAIN_TOKEN_DECIMALS: blankAsAbsent(z.coerce.number().int().min(0).max(18).optional()),
      CAMPAIGNS_TEST_CHAIN_ID: blankAsAbsent(z.coerce.number().int().positive().optional()),
      CAMPAIGNS_RISK_SIGNAL_THRESHOLD: blankAsAbsent(z.coerce.number().int().min(1).max(100).optional()),
      CAMPAIGNS_RISK_APPEAL_WINDOW_SECONDS: blankAsAbsent(z.coerce.number().int().min(60).max(31_536_000).optional()),
    }),
  );

export type CampaignsEnv = z.infer<typeof schema>;
export const env: CampaignsEnv = loadEnv(schema);
