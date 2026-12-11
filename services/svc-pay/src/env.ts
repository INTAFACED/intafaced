import { z } from 'zod';
import { edgeEnvSchema, internalServiceEnvSchema, loadEnv, s2sEnvSchema, serviceEnvSchema } from '@intafaced/config';
import { parseCustodyLayer } from '@intafaced/ledger-client';
import { parseOwnerIntegerEnv, parsePartnerFeeBpsEnv } from './fee-bps-env.js';
import { operatorCreditRailsSchema } from './operator-credit-rails-env.js';

const schema = serviceEnvSchema
  .merge(internalServiceEnvSchema)
  .merge(s2sEnvSchema)
  .merge(edgeEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-pay'),
      HTTP_PORT: z.coerce.number().int().default(4006),

      PAY_MERCHANT_CONTROLS: z.string().optional(),

      PAY_CAPTURE_RECONCILE: z.enum(['off', 'required']).default('off'),

      /**
       * Scheduled reconcile of dispatched payouts (`reconcileDispatchedPayout`). Owner-published: blank / unset
       * leaves the job off and the boot log names the blocker (`pay.payout_reconcile_interval_unset`,
       * `pay.payout_reconcile_batch_limit_unset`). Never defaulted, so no interval or batch size is invented.
       */
      PAY_PAYOUT_RECONCILE_INTERVAL_MS: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.coerce.number().int().min(1).optional(),
      ),
      PAY_PAYOUT_RECONCILE_BATCH_LIMIT: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.coerce.number().int().min(1).optional(),
      ),

      /**
       * W-withdraw-06: the worker that moves a send out of the platform past `held` (dispatch it on the chain, read its depth,
       * settle at the owner's minimum confirmations or put a refused send back). Owner-published: both set turns it on, and
       * then a create answers `held` and the worker takes it on; blank or unset leaves it off, the boot log names the blocker
       * (`pay.withdraw_advance_interval_unset`, `pay.withdraw_advance_batch_limit_unset`) and a create dispatches in the
       * request as before. Never defaulted.
       */
      PAY_WITHDRAW_ADVANCE_INTERVAL_MS: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.coerce.number().int().min(1).optional(),
      ),
      PAY_WITHDRAW_ADVANCE_BATCH_LIMIT: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.coerce.number().int().min(1).optional(),
      ),
      /**
       * W-withdraw-06: the depth at which a send out of the platform settles: how deep the chain must hold it before the
       * hold becomes a settle. Owner-set, apart from PAY_MIN_CONFIRMATIONS (the depth an arrival counts at). Blank boots, and
       * every send out refuses `pay.withdraw_confirmations_unset` before anything is held. Never defaulted.
       */
      PAY_WITHDRAW_MIN_CONFIRMATIONS: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.coerce.number().int().min(1).optional(),
      ),

      PAY_WITHDRAWAL_APPROVAL_SWEEP_MS: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.coerce.number().int().min(1000).optional(),
      ),

      PAY_B2B_RAMP: z.enum(['off', 'on']).default('off'),
      PAY_B2B_RAMP_LICENCE_ATTESTATION: z.string().optional(),

      LEDGER_URL: z.string().url().default('http://localhost:4001'),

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

      PAY_CRYPTO_WEBHOOK_SECRET: z.string().min(32),

      PAY_CARD_SANDBOX_WEBHOOK_SECRET: z.string().min(32),

      PAY_MIN_CONFIRMATIONS: z.coerce.number().int().min(1),

      PAY_WEBHOOK_TOLERANCE_SECONDS: z.coerce.number().int().min(30),

      /**
       * Fee rate for merchants whose own pricing does not state one.
       *
       * Blank / unset → null. Callers refuse `pay.fee_bps_unset` — never invent 0.
       * `z.coerce.number()` is forbidden here: Number("") === 0, which would
       * settle merchants free. Owner publishes the integer; 0 is only when they set 0.
       */
      PAY_DEFAULT_FEE_BPS: z
        .union([z.string(), z.number()])
        .optional()
        .transform((raw) => parseOwnerIntegerEnv(raw)),

      /**
       * Our fee rate with each payment partner, `<partner>=<bps>,…` (launch money model, OWNER 226): what the partner owes
       * us on a hosted-checkout payment it took, booked by `partnerFeeEarn`. The owner's number in each partner's contract,
       * so no default: a partner with no rate here refuses `pay.partner_fee_rate_unset` before the payer is shown where to
       * pay. Not the business's own price, which is what the business pays on a payment to its own wallet.
       */
      PAY_PARTNER_FEE_BPS: z
        .string()
        .optional()
        .transform((raw, ctx) => {
          try {
            return parsePartnerFeeBpsEnv(raw);
          } catch (error) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: (error as Error).message });
            return z.NEVER;
          }
        }),

      PAY_OPERATOR_CREDIT_RAILS: operatorCreditRailsSchema,

      PAY_ALLOW_SANDBOX_RAILS: z.enum(['true', 'false']).default('false'),

      PAY_CRYPTO_RPC_URL: z.string().url().optional(),
      PAY_CRYPTO_CHAIN_ID: z.coerce.number().int().positive().optional(),
      PAY_CRYPTO_DEPOSIT_SOURCE: z.enum(['testnet']).optional(),
      PAY_CRYPTO_SIGNER: z.enum(['testnet']).optional(),
      PAY_CRYPTO_ASSETS: z.string().min(1).optional(),
      PAY_REGISTER_CARD_SANDBOX: z.enum(['true', 'false']).optional(),
      PAY_CRYPTO_WATCHER_ENABLED: z.enum(['true', 'false']).default('true'),
      PAY_CRYPTO_WATCHER_INTERVAL_MS: z.coerce.number().int().min(500).max(60_000).default(2_000),
      PAY_CRYPTO_WATCHER_MAX_DELIVERY_ATTEMPTS: z.preprocess(
        (v) => (v === undefined || (typeof v === 'string' && v.trim() === '') ? undefined : v),
        z.coerce.number().int().min(1).optional(),
      ),

      PAY_CHECKOUT_RAILS: z
        .string()
        .default('crypto-native:crypto')
        .transform((value) =>
          value
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
            .map((entry) => {
              const [railId, method] = entry.split(':');
              return { railId: (railId ?? '').trim(), method: (method ?? 'crypto').trim() || 'crypto' };
            })
            .filter((r) => r.railId.length > 0),
        ),

      PAY_CHECKOUT_SESSION_TTL_SECONDS: z.coerce.number().int().min(60).max(86_400),

      PAY_LINK_DEFAULT_TTL_DAYS: z.coerce.number().int().min(1).max(3_650),
      PAY_LINK_MAX_TTL_DAYS: z.coerce.number().int().min(1).max(3_650),

      PAY_CHECKOUT_MAX_OPEN_SESSIONS: z.coerce.number().int().min(1).max(10_000),

      PAY_CHECKOUT_RISK_BAND: z.string().optional().default(''),

      PAY_CHECKOUT_SUCCESS_RATES: z.string().optional().default(''),

      /**
       * The assets a business can settle in, as ledger asset ids (`USDT,EUR`). The Balances room shows a row for each,
       * read from the ledger, so a new business sees its zero per asset. NO DEFAULT: blank refuses
       * `pay.settlement_assets_unset` and is never filled with a guessed list. Parsed and checked at boot by
       * `parseSettlementAssets` (metrics/settlement-assets.ts).
       */
      PAY_SETTLEMENT_ASSETS: z.string().optional().default(''),

      /**
       * Seconds a newly verified payout destination (or a change of a verified
       * one) is held before it can receive a payout (J-merchant-02 #5). No
       * default: blank, zero or junk is unset and every verification and change
       * refuses `pay.destination_hold_unset`. Parsed by
       * `loadDestinationHoldSeconds` (payout-destination-change.ts).
       */
      PAY_DESTINATION_HOLD_SECONDS: z.string().optional().default(''),

      /**
       * svc-identity base for D26-P1-O2 affiliate accrue after merchantSettlement.
       * Blank → noop port (settlement still posts). Never invent rates.
       */
      IDENTITY_URL: z.string().url().optional(),
      BANK_URL: z.string().url().optional(),
      IDENTITY_ADMISSION_SECRET: z.string().min(32).optional(),

      PAY_PUBLIC_BASE_PATH: z
        .string()
        .default('/api/pay')
        .transform((v) => (v === '/' ? '' : v.replace(/\/+$/, ''))),
    }),
  );

export { schema };
export const env = loadEnv(schema);
export type Env = typeof env;
