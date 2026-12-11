import { z } from 'zod';
import { edgeEnvSchema, loadEnv, serviceEnvSchema, internalServiceEnvSchema, s2sEnvSchema } from '@intafaced/config';
import { parseCustodyLayer } from '@intafaced/ledger-client';
import { parseOwnerIntegerEnv } from './fee-bps-env.js';

const bool = z
  .union([z.boolean(), z.string()])
  .transform((v) => (typeof v === 'boolean' ? v : !['0', 'false', 'off', 'no'].includes(v.toLowerCase())));

const ownerInt = z
  .union([z.string(), z.number()])
  .optional()
  .transform((raw) => parseOwnerIntegerEnv(raw));

const schema = serviceEnvSchema
  .merge(edgeEnvSchema)
  .merge(internalServiceEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-p2p'),
      HTTP_PORT: z.coerce.number().int().default(4004),

      LEDGER_URL: z.string().url().default('http://localhost:4001'),

      IDENTITY_URL: z.string().url().optional(),

      PROTOCOL_URL: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().url().optional()),
      /** RC-p2p-02: which token on the escrow's chain carries each P2P asset, `{"USDC": {"address": "0x…", "decimals": 6}}`.
       * NO DEFAULT */
      P2P_CONTRACT_ESCROW_TOKENS: z.string().optional(),
      /** RC-p2p-02: seconds a contract dispute runs before anyone may settle it by the refund agreed at open. NO DEFAULT: */
      P2P_CONTRACT_ESCROW_DISPUTE_WINDOW_SECONDS: ownerInt,

      LEDGER_CUSTODY_LAYER: z
        .string()
        .optional()
        .transform((raw, ctx) => {
          try {
            return parseCustodyLayer(raw);
          } catch (err) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: err instanceof Error ? err.message : String(err) });
            return z.NEVER;
          }
        }),

      P2P_TRADING_ENABLED: bool.default(true),

      /** Platform fee, in bps, taken off the escrowed amount at release.
       * NO DEFAULT p2p.fee_bps_unset */
      P2P_FEE_BPS: ownerInt,

      P2P_VERIFICATION_LIMITS: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().optional()),

      P2P_SECURITY_CHANGE_LOCK_SECONDS: ownerInt,

      /** P-trade-orders-03. Most ongoing orders (created, escrowed, paid, disputed) one person may hold as taker.
       * NO DEFAULT p2p.config_unset */
      P2P_ACTIVE_ORDER_CAP: ownerInt,

      /** P-trade-orders-05. Cancelled orders (own cancels and lapsed payment windows) within P2P_BUYER_CANCEL_WINDOW_HOURS that pause buying.
       * NO DEFAULT p2p.config_unset */
      P2P_BUYER_CANCEL_LIMIT: ownerInt,

      /** P-trade-orders-05. The window, in hours, that P2P_BUYER_CANCEL_LIMIT counts cancelled orders over.
       * NO DEFAULT p2p.config_unset */
      P2P_BUYER_CANCEL_WINDOW_HOURS: ownerInt,

      /** P-trade-orders-15. Seconds the buyer of a paid order waits before reminding the seller to release, counted from the mark-paid and again from each reminder. Empty is unset: every reminder then refuses `p2p.config_unset`. */
      P2P_REMIND_WAIT_SECONDS: ownerInt,

      /** P-trade-orders-15. Most reminders one order may send the seller. Empty is unset: every reminder then refuses `p2p.config_unset`. */
      P2P_REMIND_MAX: ownerInt,

      /** P-ads-merchant-06. Ad edits one person may make per UTC day. Empty is unset: every ad edit then refuses `p2p.config_unset`. No default. */
      P2P_OFFER_EDITS_PER_DAY: ownerInt,

      /** P-ads-merchant-07. The longest a share link to an ad may live, in seconds. Empty is unset: every new share link then refuses `p2p.config_unset`. No default. */
      P2P_SHARE_LINK_MAX_SECONDS: ownerInt,

      P2P_MISMATCH_TOLERANCE_BPS: ownerInt,

      /** P-trade-orders-03. Per-order fiat bounds by pair, as JSON decimal strings: `{"USDT/EUR":{"min":"10","max":"5000"}}`.
       * NO DEFAULT p2p.config_unset */
      P2P_PAIR_LIMITS: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().optional()),

      /** P-ads-merchant-01. The advertiser terms version a person accepts before posting an ad. Empty is unset: every post then refuses `p2p.config_unset` naming this setting. Changing it asks every advertiser to accept again. */
      P2P_ADVERTISER_TERMS_VERSION: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
        z.string().trim().min(1).max(64).optional(),
      ),

      /** P-ads-merchant-04. The most payment methods one ad may list. Empty is unset: every post then refuses `p2p.config_unset`. No default. */
      P2P_AD_MAX_METHODS: ownerInt,

      P2P_PRICE_MAX_DEVIATION_BPS: z.string().optional(),

      P2P_AD_CONTENT_RULES: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().optional()),

      /** P-ads-merchant-12. Compliance's posting thresholds per fiat, JSON (`posting-eligibility.ts`): a fiat maps to { minKycTier?, minCompletedOrders?, minCompletionRatePct? } as strings, or "none". Blank or a fiat not listed refuses posting in it `p2p.config_unset`; a value that is not a whole list refuses every post. */
      P2P_POSTING_THRESHOLDS: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().optional()),

      P2P_OFFER_MAX_STANDARD: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
        z
          .string()
          .regex(/^(unlimited|\d+(\.\d+)?)$/i, 'P2P_OFFER_MAX_STANDARD must be a non-negative decimal string or the literal unlimited')
          .optional(),
      ),
      /** P-ads-merchant-21: seconds the author may edit a review after leaving it.
       * NO DEFAULT p2p.config_unset */
      P2P_REVIEW_EDIT_WINDOW_SECONDS: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
        z.coerce.number().int().min(1).max(31_536_000).optional(),
      ),
      /** P-ads-merchant-22: how many of one trader's new ads a day reach their followers as a notice (whole number ≥ 1).
       * NO DEFAULT */
      P2P_FOLLOWER_NOTICES_PER_DAY: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
        z.coerce.number().int().min(1).max(1000).optional(),
      ),
      /** P-trade-orders-21: hours support has to review a completion appeal. Empty is unset → appeal refuses p2p.config_unset. */
      P2P_APPEAL_REVIEW_HOURS: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
        z.coerce.number().int().min(1).optional(),
      ),
      /** P-trade-orders-14 owner caps (whole numbers ≥ 1). Empty is unset, and an unset cap makes trades.exportFile / trades.receipt refuse p2p.config_unset. */
      P2P_EXPORT_MAX_RANGE_DAYS: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
        z.coerce.number().int().min(1).optional(),
      ),
      P2P_EXPORT_MAX_ROWS: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
        z.coerce.number().int().min(1).optional(),
      ),
      /** Order-history exports per person per UTC day. Empty is unset, and trades.exportFile refuses p2p.config_unset. */
      P2P_EXPORT_DAILY_QUOTA: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
        z.coerce.number().int().min(1).optional(),
      ),
      P2P_RECEIPT_DAILY_QUOTA: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
        z.coerce.number().int().min(1).optional(),
      ),
      P2P_RECEIPT_PER_TRADE_QUOTA: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
        z.coerce.number().int().min(1).optional(),
      ),
      P2P_OFFER_MAX_MERCHANT: z.preprocess(
        (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
        z
          .string()
          .regex(/^(unlimited|\d+(\.\d+)?)$/i, 'P2P_OFFER_MAX_MERCHANT must be a non-negative decimal string or the literal unlimited')
          .optional(),
      ),

      /** `created` → the take never finished escrowing. Nothing is locked yet.
       * NO DEFAULT p2p.escrow_deadline_unset */
      P2P_ESCROW_DEADLINE_SECONDS: ownerInt,

      /** `escrowed` → the buyer never marked the fiat sent. Refunds the seller.
       * NO DEFAULT p2p.payment_deadline_unset */
      P2P_PAYMENT_DEADLINE_SECONDS: ownerInt,

      /** `fiat_sent` → the seller never confirmed. Opens a dispute, never auto-releases.
       * NO DEFAULT p2p.release_deadline_unset */
      P2P_RELEASE_DEADLINE_SECONDS: ownerInt,

      /** `disputed` → THE MODERATOR SLA, and nothing more than that.
       * NO DEFAULT p2p.dispute_sla_unset */
      P2P_DISPUTE_SLA_SECONDS: ownerInt,

      /** How often an escalated dispute is raised again.
       * NO DEFAULT p2p.dispute_escalation_recheck_unset */
      P2P_DISPUTE_ESCALATION_RECHECK_SECONDS: ownerInt,

      /** How often the timeout + settlement sweeps run.
       * NO DEFAULT p2p.sweep_interval_unset */
      P2P_SWEEP_INTERVAL_SECONDS: ownerInt,

      /** How long a CLOSED trade keeps the account details it showed the buyer.
       * NO DEFAULT p2p.instrument_retention_unset */
      P2P_INSTRUMENT_RETENTION_DAYS: ownerInt,

      P2P_MODERATOR_USER_IDS: z.string().default(''),

      P2P_DISPUTE_RESOLVE_REQUIRES_APPROVAL: z.preprocess(
        (value) => {
          if (typeof value === 'boolean') return value ? 'true' : 'false';
          if (typeof value !== 'string' || value.trim() === '') return undefined;
          return value.trim().toLowerCase();
        },
        z
          .enum(['0', '1', 'false', 'true', 'off', 'on', 'no', 'yes'])
          .optional()
          .transform((value) => value === '1' || value === 'true' || value === 'on' || value === 'yes'),
      ),
    }),
  )
  .superRefine((value, ctx) => {
    const escrow = value.P2P_ESCROW_DEADLINE_SECONDS;
    if (escrow != null && (!Number.isInteger(escrow) || escrow < 30)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['P2P_ESCROW_DEADLINE_SECONDS'],
        message: `P2P_ESCROW_DEADLINE_SECONDS must be an integer ≥ 30, got ${escrow}`,
      });
    }

    const payment = value.P2P_PAYMENT_DEADLINE_SECONDS;
    if (payment != null && (!Number.isInteger(payment) || payment < 60)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['P2P_PAYMENT_DEADLINE_SECONDS'],
        message: `P2P_PAYMENT_DEADLINE_SECONDS must be an integer ≥ 60, got ${payment}`,
      });
    }

    const release = value.P2P_RELEASE_DEADLINE_SECONDS;
    if (release != null && (!Number.isInteger(release) || release < 60)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['P2P_RELEASE_DEADLINE_SECONDS'],
        message: `P2P_RELEASE_DEADLINE_SECONDS must be an integer ≥ 60, got ${release}`,
      });
    }

    const sla = value.P2P_DISPUTE_SLA_SECONDS;
    if (sla != null && (!Number.isInteger(sla) || sla < 3600)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['P2P_DISPUTE_SLA_SECONDS'],
        message: `P2P_DISPUTE_SLA_SECONDS must be an integer ≥ 3600, got ${sla}`,
      });
    }

    const recheck = value.P2P_DISPUTE_ESCALATION_RECHECK_SECONDS;
    if (recheck != null && (!Number.isInteger(recheck) || recheck < 60)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['P2P_DISPUTE_ESCALATION_RECHECK_SECONDS'],
        message: `P2P_DISPUTE_ESCALATION_RECHECK_SECONDS must be an integer ≥ 60, got ${recheck}`,
      });
    }

    const sweep = value.P2P_SWEEP_INTERVAL_SECONDS;
    if (sweep != null && (!Number.isInteger(sweep) || sweep < 5)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['P2P_SWEEP_INTERVAL_SECONDS'],
        message: `P2P_SWEEP_INTERVAL_SECONDS must be an integer ≥ 5, got ${sweep}`,
      });
    }

    const retention = value.P2P_INSTRUMENT_RETENTION_DAYS;
    if (retention != null && (!Number.isInteger(retention) || retention < 30 || retention > 3_650)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['P2P_INSTRUMENT_RETENTION_DAYS'],
        message: `P2P_INSTRUMENT_RETENTION_DAYS must be an integer in 30..3650, got ${retention}`,
      });
    }

    if (retention == null || sla == null) return;
    const retentionSeconds = retention * 24 * 60 * 60;
    if (retentionSeconds < sla) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['P2P_INSTRUMENT_RETENTION_DAYS'],
        message:
          `P2P_INSTRUMENT_RETENTION_DAYS (${retention}d = ${retentionSeconds}s) ` +
          `must be at least P2P_DISPUTE_SLA_SECONDS (${sla}s), ` +
          `or a purge can race an open dispute appeal.`,
      });
    }
  });

export const env = loadEnv(schema);
export type Env = typeof env;
