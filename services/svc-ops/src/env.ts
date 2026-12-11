import { z } from 'zod';
import { PROTOCOL_OPS_REASON_CODE_PATTERN } from '@intafaced/contracts/protocol-ops';
import {
  baseEnvSchema,
  edgeEnvSchema,
  httpEnvSchema,
  internalServiceEnvSchema,
  loadEnv,
  otelEnvSchema,
  s2sEnvSchema,
} from '@intafaced/config';
import { opsTestVenueSettingSchema } from './capital/test-venue.js';

const blankAsAbsent = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);

const opsEnvSchema = baseEnvSchema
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
      SUPPORT_URL: blankAsAbsent(z.string().url().optional()),
      LEDGER_URL: blankAsAbsent(z.string().url().optional()),
      NOTIFY_URL: blankAsAbsent(z.string().url().optional()),
      NATS_URL: blankAsAbsent(z.string().trim().min(1).optional()),
      NATS_STREAM_PREFIX: z.string().default('INTAFACED'),
      OPS_NOTIFY_SERVICE_SECRET: blankAsAbsent(z.string().min(32).optional()),
      /** Blank → custody wrap/execute refuse ops.custody_wrap_unset. Never invent a wrap key. */
      OPS_ERASURE_ARCHIVE_URL: blankAsAbsent(z.string().url().optional()),
      OPS_ERASURE_ARCHIVE_SECRET: blankAsAbsent(z.string().min(32).optional()),
      OPS_CUSTODY_WRAP: blankAsAbsent(z.string().optional()),
      /**
       * Owner freeze policy. Blank / unknown → execute and createApproval refuse
       * ops.custody_freeze_unset. `frozen` → ops.custody_frozen. `open` passes
       * the freeze gate only. Never invents thresholds or a send.
       */
      OPS_CUSTODY_FREEZE_POLICY: blankAsAbsent(z.string().optional()),
      OPS_RESTORE_ARCHIVE_URL: blankAsAbsent(z.string().url().optional()),
      /**
       * Owner storage target for restored data. Blank → restore.start and restore.finalize refuse
       * ops.restore_target_unset. Never invented.
       */
      OPS_RESTORE_TARGET: blankAsAbsent(z.string().min(1).max(256).optional()),
      OPS_STAFF_HOLD_CONFIRM_ACCOUNT: blankAsAbsent(
        z
          .string()
          .regex(/^[a-z][a-z0-9-]{0,62}$/, 'OPS_STAFF_HOLD_CONFIRM_ACCOUNT must be a lowercase slug (a-z, 0-9, -).')
          .optional(),
      ),
      /**
       * Owner setting: the longest expiry a staff hold may be given, in hours. Blank → no expiry is offered
       * (`ops.hold_expiry_unset`, the desk says "not set"); holds without an expiry still work. Never invented.
       */
      OPS_STAFF_HOLD_EXPIRY_MAX_HOURS: blankAsAbsent(z.coerce.number().int().positive().max(8760).optional()),
      OPS_HOME_WORK_LIST_CAP: blankAsAbsent(z.string().optional()),
      OPS_HOME_WORK_LIST_ORDER: blankAsAbsent(z.string().optional()),
      OPS_HOME_SEARCH_RESULT_CAP: blankAsAbsent(z.string().optional()),
      OPS_HOME_NOTICE_STRIP_LIMIT: blankAsAbsent(z.string().optional()),
      OPS_HOME_RECENT_ACTIVITY_LIMIT: blankAsAbsent(z.string().optional()),
      OPS_VALUATION_TEST_PRICES: blankAsAbsent(z.string().optional()),
      BANK_URL: blankAsAbsent(z.string().url().optional()),
      PAY_URL: blankAsAbsent(z.string().url().optional()),
      OPS_TEST_VENUE: opsTestVenueSettingSchema,
      /**
       * INTAFACED's builder account the TEST venues report. Owner value, never invented: blank with a TEST venue chosen,
       * svc-ops refuses to start with ops.capital.builder_account_unset.
       */
      OPS_TEST_VENUE_BUILDER_ACCOUNT: blankAsAbsent(z.string().trim().min(1).max(128).optional()),
      /**
       * How often a still-failing reconciliation alert may notify again, in seconds (OPS-reconciliation-03).
       * Blank → nothing is re-sent and each repeat names ops.alert_repeat_unset; the alert still counts. Never invented.
       */
      OPS_RECON_ALERT_REPEAT_SECONDS: blankAsAbsent(z.coerce.number().int().positive().optional()),
      /**
       * How long a recorded heartbeat may age before it is overdue, in seconds.
       * Blank → heartbeatStatus reports ops.heartbeat_window_unset and overdue stays null. Never invented.
       */
      OPS_ALERT_HEARTBEAT_MAX_AGE_SECONDS: blankAsAbsent(z.coerce.number().int().positive().optional()),
      /**
       * The severities a staff incident can be given (OPS-oncall-02), comma separated, lower snake case, never `pending`.
       * Blank → an incident can only be declared pending, and declaring with a severity refuses ops.incident_severities_unset.
       * A misspelt list refuses boot. Never invented.
       */
      OPS_INCIDENT_SEVERITIES: blankAsAbsent(z.string().optional()),
      OPS_PROTOCOL_REASON_CODES: blankAsAbsent(
        z
          .string()
          .optional()
          .refine(
            (value) =>
              value === undefined ||
              value
                .split(',')
                .map((code) => code.trim())
                .filter(Boolean)
                .every((code) => PROTOCOL_OPS_REASON_CODE_PATTERN.test(code)),
            'OPS_PROTOCOL_REASON_CODES must be comma separated lower snake case codes (a-z, 0-9, _).',
          ),
      ),
    }),
  );

export type OpsEnv = z.infer<typeof opsEnvSchema>;
export const env: OpsEnv = loadEnv(opsEnvSchema);
