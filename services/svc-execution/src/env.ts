import { z } from 'zod';
import { baseEnvSchema, edgeEnvSchema, httpEnvSchema, loadEnv, otelEnvSchema, s2sEnvSchema } from '@intafaced/config';

const blankAsAbsent = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);

const schema = baseEnvSchema
  .merge(otelEnvSchema)
  .merge(httpEnvSchema)
  .merge(edgeEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-execution'),
      HTTP_PORT: z.coerce.number().int().positive().default(4019),
      EXECUTION_VENUE_IDS: z.string().default(''),
      TRADE_URL: blankAsAbsent(z.string().url().optional()),
      /**
       * svc-matching base for TWAP/VWAP/POV start/approve/release halt-all consume
       * (`GET /markets` `venueHalted`). Unset / blank → those doors refuse
       * (missing halt source). Never invent localhost. Never POST /halt-all.
       */
      MATCHING_URL: blankAsAbsent(z.string().url().optional()),
      IDENTITY_URL: blankAsAbsent(z.string().url().optional()),
      /**
       * JSONL path for durable EMS ack journal. Parent/pause/fill journals sit beside it.
       * Blank → boot throws execution.algo_store_path_unset (never in-memory parents/pauses/fills).
       * Tests inject in-memory stores; they do not boot this process.
       */
      EXECUTION_EMS_STORE_PATH: z.string().default(''),
      EXECUTION_SOR_LETTER_BPS_SCHEDULE: z.string().default(''),
      EXECUTION_MM_SPREAD_SKEW_BANDS: z.string().default(''),
      EXECUTION_ARB_MAX_QUOTE_AGE_MS: z.string().default(''),
      /**
       * Master kill for starting already-approved TWAP/VWAP/POV parents.
       * Default OFF. Only denylist strings enable. Never invent a live schedule when unset.
       */
      EXECUTION_ALGO_JOBS_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(String(v).toLowerCase()))),
      CONNECT_DATA_LAKE_TSDB_URL: blankAsAbsent(z.string().url().optional()),
      CONNECT_DATA_LAKE_RETENTION_DAYS: z.string().default(''),
      CONNECT_DATA_LAKE_DRAIN_INTERVAL_MS: z.string().default(''),
    }),
  );

export type ExecutionEnv = z.infer<typeof schema>;
export const env: ExecutionEnv = loadEnv(schema);
