import { supportSurveyCapEnv } from './survey-cap-env.js';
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
      PAY_URL: z.string().url().optional(),
      LEDGER_CUSTODY_LAYER: z
        .string()
        .optional()
        .transform((raw) => (raw ?? '').trim().toLowerCase() || 'off')
        .pipe(z.enum(['on', 'off'], { message: 'LEDGER_CUSTODY_LAYER must be "on" or "off"' })),
      BANK_URL: z.string().url().optional(),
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
      SUPPORT_ATTACHMENT_RESCAN_SECONDS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      SUPPORT_ATTACHMENT_RESCAN_BATCH: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      SUPPORT_ATTACHMENT_STORE: z.string().optional(),
      SUPPORT_MALWARE_SCANNER: z.string().optional(),
      SUPPORT_LOCAL_TEST_SCAN_DELAY_MS: z.string().optional(),
      SUPPORT_SURVEY_CAP: supportSurveyCapEnv,
      /**
       * How many requests one bulk change may hold. Blank is an owner value left unset: a bulk change refuses
       * support.bulk_cap_unset and the desk says so. Never defaulted.
       */
      SUPPORT_BULK_CAP: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      /**
       * How many comments a requester may add to one request (SP-api-01). Blank is an owner value left unset: a
       * requester's comment refuses support.comment_cap_unset. Operators are not capped. Never defaulted.
       */
      SUPPORT_COMMENT_CAP: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      /**
       * How many check attempts one request may take at the balance disclosure gate (RC-support-public-01). Blank is an
       * owner value left unset: every check refuses support.verification_attempts_unset. Never defaulted.
       */
      SUPPORT_VERIFICATION_ATTEMPTS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      SUPPORT_COMPLAINT_RESPONSE_DAYS: z.preprocess(
        (v) => (v === '' ? undefined : v),
        z.coerce.number().int().positive().max(366).optional(),
      ),
      /**
       * How many personal views one person may save, and how many shared views the desk may keep.
       * Blank is unset: a save refuses support.view_cap_unset and names the setting. Never defaulted.
       */
      SUPPORT_VIEW_PERSONAL_CAP: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(0).optional()),
      SUPPORT_VIEW_SHARED_CAP: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(0).optional()),
      SUPPORT_CUSTOMER_SEES: supportCustomerSeesEnv,
      /**
       * The name of the desk group fraud reports go to (SP-tickets-01). Blank refuses every fraud report with
       * support.fraud_route_unset; a name the desk has no group for refuses support.fraud_route_missing. Never defaulted.
       */
      SUPPORT_FRAUD_GROUP: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).max(80).optional()),
      /**
       * How many live request forms and ticket fields the desk may keep (SP-tickets-03). Blank refuses every definition
       * with support.form_cap_unset / support.field_cap_unset. Never defaulted.
       */
      SUPPORT_FORM_CAP: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(0).optional()),
      SUPPORT_FIELD_CAP: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(0).optional()),
      /**
       * The fewest characters a macro shortcode may have (SP-desk-02). Blank refuses every macro save with
       * support.shortcode_rule_unset. Never defaulted.
       */
      SUPPORT_MACRO_SHORTCODE_MIN: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      /**
       * How many help-answer votes one account or signed-out reader may cast in the window below.
       * Either one blank refuses every vote with support.feedback_rate_limit_unset. Never defaulted.
       */
      SUPPORT_FEEDBACK_RATE_LIMIT: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      SUPPORT_FEEDBACK_RATE_WINDOW_SECONDS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      /**
       * Switches the help answer panel on. The value is never returned or sent on.
       * Blank refuses support.assistant_model_unset. Never defaulted.
       */
      SUPPORT_ASSISTANT_MODEL: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(1).optional()),
      SUPPORT_SEARCH_QUERY_MAX: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      /**
       * How many segments one help article may be restricted to (SP-help-centre-02). Blank is an owner value left unset:
       * restricting an article to a segment refuses support.kb_segment_cap_unset. Never defaulted.
       */
      SUPPORT_KB_SEGMENT_CAP: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      /**
       * The guest path (SP-tickets-01). The link lifetime, the per-address rate and its window, how long a guest's address
       * is kept, and the key (32 bytes as hex) that seals it. Each blank refuses every guest request by name
       * (support.guest_link_ttl_unset, support.guest_rate_limit_unset, support.guest_retention_unset,
       * support.guest_address_key_unset). Never defaulted.
       */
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
      SUPPORT_MULE_POLICY: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().min(1).optional()),
      STAFF_HEARTBEAT_WINDOW_SECONDS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      /**
       * Live chat (SP-chat-01). The customer messages one chat may send per window and the window, and how long a signed
       * identity claim for an embedding page works. Each blank refuses by name (support.chat_rate_limit_unset,
       * support.chat_identity_ttl_unset). Never defaulted.
       */
      SUPPORT_CHAT_RATE_LIMIT: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      SUPPORT_CHAT_RATE_WINDOW_SECONDS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      SUPPORT_CHAT_IDENTITY_TTL_SECONDS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      SUPPORT_CHAT_EMAIL: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['identity']).optional()),
      SUPPORT_CHAT_PRECHAT_FIELDS: z
        .string()
        .optional()
        .transform((v) => [
          ...new Set(
            (v ?? '')
              .split(',')
              .map((f) => f.trim())
              .filter(Boolean),
          ),
        ])
        .pipe(z.array(z.enum(['name', 'email']))),
      SUPPORT_ROUTING_SWEEP_SECONDS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
    }),
  );

export type SupportEnv = z.infer<typeof schema>;
export const env: SupportEnv = loadEnv(schema);
