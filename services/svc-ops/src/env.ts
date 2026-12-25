import { z } from 'zod';
import {
  EnvError,
  baseEnvSchema,
  edgeEnvSchema,
  httpEnvSchema,
  internalServiceEnvSchema,
  isExplicitDevOrTest,
  isProductionPosture,
  loadEnv,
  otelEnvSchema,
  s2sEnvSchema,
} from '@intafaced/config';

const blankAsAbsent = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);

export const DEFAULT_RECON_POLL_MS = 5_000;
export const DEFAULT_RELAY_POLL_MS = 3_000;
export const OPS_POLL_OVERRIDE_PRODUCTION_REFUSE_CODE = 'ops.poll_interval_override_in_production_posture' as const;

const POLL_OVERRIDE_VARS = ['OPS_RECON_POLL_MS', 'OPS_RELAY_POLL_MS'] as const;

export const opsEnvSchema = baseEnvSchema
  .merge(otelEnvSchema)
  .merge(httpEnvSchema)
  .merge(edgeEnvSchema)
  .merge(internalServiceEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-ops'),
      HTTP_PORT: z.coerce.number().int().positive().default(4022),
      IDENTITY_URL: blankAsAbsent(z.string().url().optional()),
      LEDGER_URL: blankAsAbsent(z.string().url().optional()),
      NOTIFY_URL: blankAsAbsent(z.string().url().optional()),
      NATS_URL: blankAsAbsent(z.string().trim().min(1).optional()),
      NATS_STREAM_PREFIX: z.string().default('INTAFACED'),
      OPS_NOTIFY_SERVICE_SECRET: blankAsAbsent(z.string().min(32).optional()),
      OPS_ERASURE_ARCHIVE_URL: blankAsAbsent(z.string().url().optional()),
      OPS_ERASURE_ARCHIVE_SECRET: blankAsAbsent(z.string().min(32).optional()),
      OPS_RESTORE_ARCHIVE_URL: blankAsAbsent(z.string().url().optional()),
      /** Owner storage target for restored data. Blank → restore.start and restore.finalize refuse ops.restore_target_unset. Never invented. */
      OPS_RESTORE_TARGET: blankAsAbsent(z.string().min(1).max(256).optional()),
      OPS_HOME_WORK_LIST_CAP: blankAsAbsent(z.string().optional()),
      OPS_HOME_WORK_LIST_ORDER: blankAsAbsent(z.string().optional()),
      OPS_HOME_SEARCH_RESULT_CAP: blankAsAbsent(z.string().optional()),
      OPS_HOME_NOTICE_STRIP_LIMIT: blankAsAbsent(z.string().optional()),
      OPS_HOME_RECENT_ACTIVITY_LIMIT: blankAsAbsent(z.string().optional()),
      OPS_VALUATION_TEST_PRICES: blankAsAbsent(z.string().optional()),
      BANK_URL: blankAsAbsent(z.string().url().optional()),
      PAY_URL: blankAsAbsent(z.string().url().optional()),
      /** How often a still-failing reconciliation alert may notify again, in seconds (OPS-reconciliation-03).
       * NO DEFAULT ops.alert_repeat_unset */
      OPS_RECON_ALERT_REPEAT_SECONDS: blankAsAbsent(z.coerce.number().int().positive().optional()),
      /** Dev/test-only override for the reconciliation evaluation feed poll interval in ms (default 5000). Refused at boot in production posture. */
      OPS_RECON_POLL_MS: blankAsAbsent(z.coerce.number().int().min(100).max(60_000).optional()),
      /** Dev/test-only override for the reconciliation alert outbox relay poll interval in ms (default 3000). Refused at boot in production posture. */
      OPS_RELAY_POLL_MS: blankAsAbsent(z.coerce.number().int().min(100).max(60_000).optional()),
    }),
  );

export type OpsEnv = z.infer<typeof opsEnvSchema>;

export function assertOpsPollOverridesAllowed(source: Record<string, unknown> = process.env): void {
  const overridden = POLL_OVERRIDE_VARS.filter((key) => {
    const raw = source[key];
    return raw !== undefined && (typeof raw !== 'string' || raw.trim() !== '');
  });
  if (overridden.length === 0) return;
  const appEnv = typeof source.APP_ENV === 'string' ? source.APP_ENV : undefined;
  const nodeEnv = typeof source.NODE_ENV === 'string' ? source.NODE_ENV : undefined;
  if (isProductionPosture(source) || !isExplicitDevOrTest(appEnv) || nodeEnv === 'production') {
    throw new EnvError(
      `${overridden.join(', ')} (${OPS_POLL_OVERRIDE_PRODUCTION_REFUSE_CODE}): ` +
        'only allowed when APP_ENV is exactly "dev" or "test" and NODE_ENV is not "production"',
      overridden.map((key) => `${key}: ${OPS_POLL_OVERRIDE_PRODUCTION_REFUSE_CODE}`),
    );
  }
}

export function loadOpsEnv(source: Record<string, unknown> = process.env): OpsEnv {
  assertOpsPollOverridesAllowed(source);
  return loadEnv(opsEnvSchema, source);
}

export const env: OpsEnv = loadOpsEnv();
