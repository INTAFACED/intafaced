import { z } from 'zod';
import { edgeEnvSchema, loadEnv, s2sEnvSchema, serviceEnvSchema } from '@intafaced/config';
import { DEFAULT_SMS_MAX_CHARS, GATEWAY_ENV, parseRequiredChannels } from './channels/registry.js';
import { OUT_OF_APP_CHANNELS } from './channels/channel.js';

/**
 * svc-notify environment.
 *
 * Self-mounts /trpc, so it must authenticate the edge principal. No ledger
 * client. Guest outreach ingress uses a dedicated ops producer secret; it never
 * makes service-credential calls or moves value.
 *
 * THE CHANNEL CREDENTIALS (§0.4)
 *
 * Email, push and SMS each reach the world through a gateway URL the owner
 * configures. Whoever answers that URL is the owner's choice and is named
 * nowhere in this repository: §0.7 keeps partner names out of shipped code, and
 * keeping the name out of the code is also what makes changing provider an env
 * change rather than a release.
 *
 * A channel with no URL is not "off". It is UNCONFIGURED, and it refuses every
 * message by name so the refusal is on the record — see `channels/gateway.ts`.
 *
 * WHY THAT IS NOT ENOUGH ON ITS OWN, AND WHAT `NOTIFY_REQUIRED_CHANNELS` DOES
 *
 * An honest refusal is the right behaviour in dev and in test. In a deployment
 * that is supposed to be sending margin calls it is a silent outage with a good
 * paper trail — nobody reads a delivery table until somebody complains.
 *
 * So the operator states which channels this deployment depends on, and a
 * required channel with no credentials is FATAL AT BOOT. Same posture as
 * `EDGE_PRINCIPAL_SECRET` in `@intafaced/config`: no default, no fallback, the
 * process refuses to start. A notifier that cannot notify should page somebody
 * at deploy time, not at 3am through a borrower.
 *
 *   dev / test    unset means "nothing required". Frictionless: no gateway is
 *                 needed to run the suite or the local stack.
 *   staging/prod  unset is itself FATAL. The operator must write `none` to say
 *                 "in-app only, on purpose" — because "decided" and "never
 *                 thought about it" must not look the same in a config file.
 *
 * This variable does NOT decide which channels a product should use. That is the
 * owner's call, and inventing it here would be inventing product law. It only
 * makes the decision explicit and its absence loud.
 */

const blankAsAbsent = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);

const bool = (defaultOn: boolean) =>
  blankAsAbsent(
    z
      .union([z.boolean(), z.string()])
      .default(defaultOn)
      .transform((v) => (typeof v === 'boolean' ? v : !['0', 'false', 'off', 'no'].includes(v.trim().toLowerCase()))),
  );

const ENFORCED_APP_ENVS = ['staging', 'prod'] as const;

const schema = serviceEnvSchema
  .merge(edgeEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-notify'),
      HTTP_PORT: z.coerce.number().int().default(4015),
      NOTIFY_OPS_SERVICE_SECRET: blankAsAbsent(z.string().min(32).optional()),
      NOTIFY_SUPPORT_SERVICE_SECRET: blankAsAbsent(z.string().min(32).optional()),
      NOTIFY_GUEST_ADDRESS_MAX_PER_WINDOW: z.coerce.number().int().min(1).max(100).default(3),
      NOTIFY_GUEST_ADDRESS_WINDOW_MS: z.coerce.number().int().min(1000).max(86400000).default(900000),

      NOTIFY_FANOUT_ENABLED: bool(true),

      NOTIFY_OUT_OF_APP_ENABLED: bool(true),

      NOTIFY_INCIDENT_SILENCE: bool(false),

      /**
       * Explicit all-clear for the incident-silence latch. Never invents
       * recovered: halt-all / one-market halt / missing matching source still
       * refuse allFine.
       */
      NOTIFY_INCIDENT_ALL_CLEAR: bool(false),

      NOTIFY_EMAIL_GATEWAY_URL: blankAsAbsent(z.string().url().optional()),
      NOTIFY_EMAIL_GATEWAY_TOKEN: blankAsAbsent(z.string().min(16).optional()),

      NOTIFY_PUSH_GATEWAY_URL: blankAsAbsent(z.string().url().optional()),
      NOTIFY_PUSH_GATEWAY_TOKEN: blankAsAbsent(z.string().min(16).optional()),
      NOTIFY_PUSH_PUBLIC_KEY: blankAsAbsent(
        z
          .string()
          .trim()
          .regex(/^[A-Za-z0-9_-]{16,256}$/)
          .optional(),
      ),

      NOTIFY_SMS_GATEWAY_URL: blankAsAbsent(z.string().url().optional()),
      NOTIFY_SMS_GATEWAY_TOKEN: blankAsAbsent(z.string().min(16).optional()),

      NOTIFY_REQUIRED_CHANNELS: blankAsAbsent(z.string().optional()),

      NOTIFY_GATEWAY_TIMEOUT_MS: z.coerce.number().int().min(250).max(25_000).default(5_000),

      NOTIFY_SMS_MAX_CHARS: z.coerce.number().int().min(64).max(1_600).default(DEFAULT_SMS_MAX_CHARS),

      NOTIFY_MAX_DELIVERY_ATTEMPTS: blankAsAbsent(z.coerce.number().int().min(1).max(5).optional()),

      NOTIFY_VERIFY_TTL_MINUTES: blankAsAbsent(z.coerce.number().int().min(1).max(120).optional()),

      NOTIFY_VERIFY_CODE_PEPPER: blankAsAbsent(z.string().min(1).optional()),

      NOTIFY_EMAIL_TEST_OUTBOX: blankAsAbsent(z.string().optional()),
      NOTIFY_PUSH_TEST_OUTBOX: blankAsAbsent(z.string().optional()),
      /**
       * Ports an alert webhook may post to, comma separated (`443`). NO DEFAULT. Blank refuses every webhook save
       * (`notify.alert_webhook_ports_unset`).
       */
      NOTIFY_ALERT_WEBHOOK_PORTS: blankAsAbsent(z.string().optional()),
      /**
       * Seconds to wait before each resend of a failed alert webhook, comma separated (`5,5,5` resends three times, 5 s apart).
       * NO DEFAULT. Blank resends nothing, and each failed attempt says so.
       */
      NOTIFY_ALERT_WEBHOOK_RETRY_SECONDS: blankAsAbsent(z.string().optional()),
      NOTIFY_ALERT_WEBHOOK_TEST_LOOPBACK: blankAsAbsent(z.string().optional()),
      NOTIFY_STATUS_MAIL_TRANSPORT: blankAsAbsent(z.string().optional()),
      NOTIFY_STATUS_MAIL_OUTBOX: blankAsAbsent(z.string().optional()),
      /** Signs the confirm, manage and unsubscribe links in status mail. Unset: subscribing refuses with status.challenge_unset. */
      NOTIFY_STATUS_LINK_SECRET: blankAsAbsent(z.string().min(32).optional()),
      /** The public site origin the links in status mail open, e.g. https://example.test. No default. */
      NOTIFY_PUBLIC_ORIGIN: blankAsAbsent(z.string().url().optional()),
      NOTIFY_SECURITY_PAGE_ON: bool(false),

      TRADE_URL: blankAsAbsent(z.string().url().optional()),

      /**
       * The launch desk's read-only Telegram alerts (telegram/desk.ts). The bot token is a secret; blank or unset turns the
       * channel off with `notify.telegram_token_unset`. The webhook secret (32+ characters) is the header the bot API sends
       * with every update; without it the webhook refuses every update. svc-trade's `venue.deskSnapshot` is read at TRADE_URL.
       */
      NOTIFY_TELEGRAM_BOT_TOKEN: blankAsAbsent(z.string().min(1).optional()),
      NOTIFY_TELEGRAM_WEBHOOK_SECRET: blankAsAbsent(z.string().min(32).optional()),
      NOTIFY_TELEGRAM_BOT_NAME: blankAsAbsent(z.string().max(64).optional()),
      NOTIFY_TELEGRAM_TEST_OUTBOX: blankAsAbsent(z.string().optional()),

      /**
       * Owner-published page size for live mark `GET /api/v1/markets?limit=`.
       * Blank / unset is unpublished — never 50. Trade cap is 500. Owner may
       * set 500 explicitly. Omit with TRADE_URL set refuses
       * `notify.markets_list_limit_unset` rather than dumping the listing.
       */
      NOTIFY_MARKETS_LIST_LIMIT: blankAsAbsent(z.coerce.number().int().min(1).max(500).optional()),

      /**
       * Notification centre page size `notify.list` is asked for (list door caps at 100).
       * NO DEFAULT. Blank / unset reports `notify.list_limit_unset` — never invent 20.
       */
      NOTIFY_INBOX_PAGE_SIZE: blankAsAbsent(z.coerce.number().int().min(1).max(100).optional()),

      /**
       * The bell's "<cap>+" ceiling. NO DEFAULT. Blank / unset reports
       * `notify.unread_cap_unset` — never invent 99; the bell shows the exact count.
       */
      NOTIFY_INBOX_UNREAD_CAP: blankAsAbsent(z.coerce.number().int().min(1).max(10000).optional()),

      /**
       * Consecutive terminal send failures to one address before it is quarantined.
       * NO DEFAULT. Blank / unset quarantines nobody, and the operator page says
       * `notify.quarantine_threshold_unset` — never invent 3.
       */
      NOTIFY_QUARANTINE_FAILURE_THRESHOLD: blankAsAbsent(z.coerce.number().int().min(1).max(100).optional()),

      /**
       * Furthest, in days, an alert may be set to expire. NO DEFAULT. Blank / unset refuses an alert that names an expiry
       * (`notify.alert_expiry_max_unset`); an alert with no expiry is unaffected. Never invent 90.
       */
      NOTIFY_ALERT_MAX_EXPIRY_DAYS: blankAsAbsent(z.coerce.number().int().min(1).max(3650).optional()),

      /**
       * Longest, in characters, an alert's name or message may be. NO DEFAULT. Blank / unset refuses an alert that has either
       * (`notify.alert_text_limit_unset`).
       */
      NOTIFY_ALERT_TEXT_MAX_LENGTH: blankAsAbsent(z.coerce.number().int().min(1).max(2000).optional()),

      /**
       * Most conditions one alert may hold, the main one included. NO DEFAULT. Blank / unset refuses an alert that adds a
       * condition (`notify.alert_conditions_limit_unset`); an alert with one condition is unaffected.
       */
      NOTIFY_ALERT_MAX_CONDITIONS: blankAsAbsent(z.coerce.number().int().min(2).max(20).optional()),

      /**
       * Most price alerts one person may hold open, active or paused. NO DEFAULT. Blank / unset refuses every price alert create
       * (`notify.alert_quota_unset`); at the cap a create is refused `alert.quota_reached`.
       */
      NOTIFY_ALERT_MAX_ACTIVE_PRICE: blankAsAbsent(z.coerce.number().int().min(1).max(10000).optional()),

      /**
       * Repeating frequencies an alert may choose, comma separated (`every_crossing`). NO DEFAULT. Blank / unset leaves every
       * alert one-shot and refuses a repeating one (`notify.alert_frequency_unset`).
       */
      NOTIFY_ALERT_FREQUENCIES: blankAsAbsent(
        z
          .string()
          .transform((value) =>
            value
              .split(',')
              .map((part) => part.trim())
              .filter((part) => part !== ''),
          )
          .pipe(z.array(z.enum(['every_crossing'])))
          .optional(),
      ),

      /**
       * Burst auto-stop window, in minutes. NO DEFAULT. The rule is armed only when this and the count are both set; blank leaves it
       * off and the alerts page says so.
       */
      NOTIFY_ALERT_BURST_WINDOW_MINUTES: blankAsAbsent(z.coerce.number().int().min(1).max(1440).optional()),

      /**
       * Most triggers one alert may have inside the burst window. NO DEFAULT. An alert that triggers more often is stopped with the
       * reason `burst`; blank leaves the rule off.
       */
      NOTIFY_ALERT_BURST_MAX_TRIGGERS: blankAsAbsent(z.coerce.number().int().min(1).max(1000).optional()),

      /**
       * Days an alert's trigger-log row is kept. NO DEFAULT. Blank / unset writes no log and the trigger log read refuses
       * (`notify.alert_trigger_log_retention_unset`); alerts still fire.
       */
      NOTIFY_ALERT_TRIGGER_LOG_DAYS: blankAsAbsent(z.coerce.number().int().min(1).max(3650).optional()),

      /**
       * The owner's account plan table (BK-acct-04): the one owner value svc-bank also reads, set once for both.
       * `{ "defaultPlanId", "plans": [{ "id", "name", … }] }`. Alert quotas are set per plan on the charts settings page
       * (J-charts-desk-18 #6). NO DEFAULT: blank or not in shape, no plan quota applies, the page says the plans are not set,
       * and the deployment's NOTIFY_ALERT_MAX_ACTIVE_PRICE still holds.
       */
      BANK_PLANS_JSON: z.string().optional(),

      NOTIFY_INBOX_RETENTION_DAYS: blankAsAbsent(z.coerce.number().int().min(1).max(3650).optional()),

      MATCHING_URL: blankAsAbsent(z.string().url().optional()),

      P2P_URL: blankAsAbsent(z.string().url().optional()),

      NOTIFY_WHALE_FLOW_ALLOWLIST: blankAsAbsent(z.string().optional()),
    }),
  )
  .superRefine((parsed, ctx) => {
    for (const channel of OUT_OF_APP_CHANNELS) {
      const names = GATEWAY_ENV[channel];
      const url = parsed[names.url];
      const token = parsed[names.token];
      if (url && !token) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [names.token],
          message: `${channel} gateway URL is set without ${names.token}. An unauthenticated notification gateway is an open relay — set the token, or unset the URL and let the channel refuse honestly.`,
        });
      }
    }

    const enforced = (ENFORCED_APP_ENVS as readonly string[]).includes(parsed.APP_ENV);

    if (enforced && parsed.NOTIFY_REQUIRED_CHANNELS === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['NOTIFY_REQUIRED_CHANNELS'],
        message:
          `APP_ENV=${parsed.APP_ENV} must state which out-of-app channels this deployment depends on. ` +
          'Set NOTIFY_REQUIRED_CHANNELS to a comma-separated subset of email,push,sms — or to `none` if in-app delivery ' +
          'alone is the intended posture. There is no default because "decided" and "never considered" must not look alike.',
      });
      return;
    }

    const required = parseRequiredChannels(parsed.NOTIFY_REQUIRED_CHANNELS);
    if (!required.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['NOTIFY_REQUIRED_CHANNELS'],
        message: `unknown channel(s): ${required.invalid.join(', ')}. Allowed: ${OUT_OF_APP_CHANNELS.join(', ')} — or \`none\`.`,
      });
      return;
    }

    for (const channel of required.channels) {
      const names = GATEWAY_ENV[channel];
      const missing = [names.url, names.token].filter((name) => !parsed[name]);
      if (missing.length > 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['NOTIFY_REQUIRED_CHANNELS'],
          message:
            `${channel} is listed in NOTIFY_REQUIRED_CHANNELS but ${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} not set. ` +
            'A deployment that depends on this channel must not start without it — every message would be refused and the outage would ' +
            'be visible only to whoever reads notify.deliveries.',
        });
      }
    }

    if (required.channels.length > 0 && !parsed.NOTIFY_OUT_OF_APP_ENABLED) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['NOTIFY_OUT_OF_APP_ENABLED'],
        message:
          `NOTIFY_REQUIRED_CHANNELS lists ${required.channels.join(', ')} while NOTIFY_OUT_OF_APP_ENABLED is off, so every ` +
          'required channel would refuse. Turn sending on, or stop requiring the channels.',
      });
    }

    if (required.channels.length > 0 && !parsed.NOTIFY_FANOUT_ENABLED) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['NOTIFY_FANOUT_ENABLED'],
        message:
          `NOTIFY_REQUIRED_CHANNELS lists ${required.channels.join(', ')} while NOTIFY_FANOUT_ENABLED is off, so consumers ` +
          'ack, insert no inbox rows, and send nothing. Turn fan-out on, or stop requiring the channels.',
      });
    }
  });

export const envSchema = schema;
export const env = loadEnv(schema);
export type Env = typeof env;
