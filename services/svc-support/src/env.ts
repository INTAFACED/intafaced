import { supportSurveyCapEnv } from './survey-cap-env.js';
import { z } from 'zod';
import { edgeEnvSchema, internalServiceEnvSchema, loadEnv, s2sEnvSchema, serviceEnvSchema } from '@intafaced/config';
import { supportCustomerSeesEnv } from './customer-sees-env.js';

/**
 * svc-support — durable tickets in Postgres (schema `support`).
 * DATABASE_URL is required (serviceEnvSchema) so the desk survives restarts
 * and multi-replica claims stay exclusive. Still no ledger, and never one.
 *
 * INTERNAL_SERVICE_SECRET is now required, and the reason is narrow: reading
 * account state from svc-identity is an S2S call and `/internal/account/:userId`
 * hard-401s an unauthenticated caller. Required rather than optional because a
 * desk that boots without it looks healthy and then reports every account as
 * unread — a degraded mode that is indistinguishable, from the operator's
 * chair, from every account genuinely being unreadable. Refusing to start says
 * it once, loudly, at deploy time. (`compose-secret-parity` holds the other
 * half: the compose block must actually supply it.)
 *
 * IDENTITY_URL is optional with a dev default, matching `svc-trade`. It is not
 * a secret and a missing one is a wrong address, not a silent authority hole.
 */
const schema = serviceEnvSchema
  .merge(edgeEnvSchema)
  .merge(internalServiceEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      HTTP_PORT: z.coerce.number().int().positive().default(4017),
      /** svc-identity, for the account-state read port. Never written to. */
      IDENTITY_URL: z.string().url().default('http://localhost:4002'),
      /**
       * svc-trade, for the order read port. Unset means the desk reports
       * unknown rather than calling a guessed address. Never a ledger URL.
       */
      TRADE_URL: z.string().url().optional(),
      /** svc-pay, for its record-ownership door (J-support-public-20 #1). Unset, a withdrawal or deposit link refuses unverifiable. */
      PAY_URL: z.string().url().optional(),
      /**
       * The custody switch, the value svc-ledger reads, read the way its parser reads it (ledger-client
       * parseCustodyLayer; svc-support may not depend on the ledger client): unset or blank is `off`, any value but `on`
       * or `off` refuses to start. Off, as launch runs, INTAFACED holds none of a customer's money: a withdrawal the desk
       * links is one the customer's own wallet signed on their venue account, which svc-trade answers for, and its
       * destination is read from svc-trade too (J-support-public-20 #1 #2). On, svc-pay answers for both.
       */
      LEDGER_CUSTODY_LAYER: z
        .string()
        .optional()
        .transform((raw) => (raw ?? '').trim().toLowerCase() || 'off')
        .pipe(z.enum(['on', 'off'], { message: 'LEDGER_CUSTODY_LAYER must be "on" or "off"' })),
      /**
       * svc-bank, for one question on a scam report: did this person send this transfer (J-bank-18 #3,
       * `bank-scam-transfer.ts`)? Unset means no transfer can be checked, so a scam report is not taken. Never written to.
       */
      BANK_URL: z.string().url().optional(),
      /**
       * Seconds without a heartbeat before an online or busy agent reads as
       * offline. Blank is an owner value left unset: availability stays as
       * last set and the desk says so. Never defaulted.
       */
      /**
       * Staff roles the owner marks as seeing every group once groups exist,
       * comma separated (agent, lead). Blank marks none: scope then follows
       * group membership and assignment only. Never defaulted.
       */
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
      /**
       * Seconds between passes that scan again the attachments a crash or a scanner outage left held, and how many one
       * pass takes. Both are owner values: while either is blank no pass runs, held files wait for the owner's retry, and
       * the desk says so. Never defaulted.
       */
      SUPPORT_ATTACHMENT_RESCAN_SECONDS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      SUPPORT_ATTACHMENT_RESCAN_BATCH: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
      /**
       * LOCAL-TEST attachment adapters (`local-test-memory`, `local-test-eicar`). Blank installs none and attach refuses
       * with the missing piece named. Refused at boot unless APP_ENV is exactly dev or test. Never set in production.
       */
      SUPPORT_ATTACHMENT_STORE: z.string().optional(),
      SUPPORT_MALWARE_SCANNER: z.string().optional(),
      /** LOCAL-TEST only: how long the `local-test-eicar` scanner takes per file, in milliseconds. Blank is none. */
      SUPPORT_LOCAL_TEST_SCAN_DELAY_MS: z.string().optional(),
      /** SP-csat-02: owner cap on how many surveys exist; blank allows only the first. */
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
      /**
       * A complaint's final-response limit, in calendar days from its acknowledgement (BK-safe-03, J-bank-18 #5). Blank is an
       * owner value left unset: complaints are still taken and acknowledged, and each deadline reads "not set". Never defaulted.
       */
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
      /**
       * Which agent-set properties a customer reads on their own request (SP-tickets-04): a comma list of `priority` and
       * `type`, or `none`. Blank reads unset and shows the customer neither. Never defaulted.
       */
      SUPPORT_CUSTOMER_SEES: supportCustomerSeesEnv,
      /**
       * The name of the desk group fraud reports go to (SP-tickets-01). Blank refuses every fraud report with
       * support.fraud_route_unset; a name the desk has no group for refuses support.fraud_route_missing. Never defaulted.
       */
      // The desk's group names are 1 to 80 characters, so a longer name could never match one.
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
      /**
       * Tighter than the contract bound of 200 on a search query. Blank leaves that bound.
       * A longer query refuses support.search_query_too_long. Never defaulted.
       */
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
      /**
       * Where guest verification mail is sent from: svc-notify's address and svc-support's own secret for its guest
       * verification door (never the internal or edge secret), and the customer app origin the links open. Any one blank
       * keeps every guest request pending with vendor.email.
       */
      NOTIFY_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
      NOTIFY_SUPPORT_SERVICE_SECRET: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(32).optional()),
      SUPPORT_PUBLIC_ORIGIN: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),
      /**
       * The owner's official channel list (I-signin-sessions-26), as JSON: `{ "domains": [...], "senders": [...],
       * "channels": [{ "label", "url" }] }`. Blank is unpublished: /help/official-channels says so and checks nothing. A
       * value that is not a valid list refuses boot (officialChannelsFromEnv). Never defaulted.
       */
      SUPPORT_OFFICIAL_CHANNELS: z.preprocess((v) => (v === '' ? undefined : v), z.string().min(2).optional()),
      /** The owner's money-mule policy text (BK-safe-02). Blank is unpublished: /help/mule-policy says so. Never defaulted. */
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
      /**
       * Where a chat continued by email is mailed from (J-support-public-05 #7): `identity` asks svc-identity to mail the
       * signed-in customer's own proved address (`POST /internal/mail`). Blank, the owner's provider setting unset, answers
       * `vendor.email` and the chat stays open.
       */
      SUPPORT_CHAT_EMAIL: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['identity']).optional()),
      /**
       * The pre-chat fields a guest is asked for, comma separated (name, email). Blank asks for a free-text first message
       * only. A guest's address is sealed with SUPPORT_GUEST_ADDRESS_KEY and kept for SUPPORT_GUEST_RETENTION_DAYS.
       */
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
      /** How often the routing worker re-selects waiting requests (SP-routing-01). Blank: no sweep; routing runs on desk actions only. */
      SUPPORT_ROUTING_SWEEP_SECONDS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().optional()),
    }),
  );

export type SupportEnv = z.infer<typeof schema>;
export const env: SupportEnv = loadEnv(schema);
