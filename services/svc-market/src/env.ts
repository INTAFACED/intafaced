import { z } from 'zod';
import { edgeEnvSchema, internalServiceEnvSchema, loadEnv, s2sEnvSchema, serviceEnvSchema } from '@intafaced/config';
import { marketHouseCommissionBpsSchema } from './house-commission-bps.js';

const blankAsAbsent = <T extends z.ZodTypeAny>(inner: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);

const schema = serviceEnvSchema
  .merge(edgeEnvSchema)
  .merge(internalServiceEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-market'),
      /** 4018: every port from 4000 to 4017 is claimed in docker-compose.apps.yml. */
      HTTP_PORT: z.coerce.number().int().positive().default(4018),

      /** svc-token's internal address — the source of `vendorSlots` for listing slots. */
      TOKEN_URL: z.string().url().default('http://localhost:4003'),

      /** svc-ledger — purchase settlement only. */
      LEDGER_URL: z.string().url().default('http://localhost:4001'),

      /**
       * svc-identity base for affiliate accrue + payout after marketPurchase.
       * Blank → noop ports (purchase still posts). Never invent rates. No localhost default.
       */
      IDENTITY_URL: z.string().url().optional(),

      /**
       * House commission in basis points (0..9999). Optional on purpose:
       * missing / whitespace → refuse every purchase. Do not invent 0.
       */
      MARKET_HOUSE_COMMISSION_BPS: marketHouseCommissionBpsSchema,

      /**
       * MC-market-02, owner values with no default. MARKET_PURCHASE_HOLD ('on' | 'off'; blank is off) decides whether a
       * new purchase is held until its refund window ends. MARKET_REFUND_WINDOW_SECONDS is that window; with the switch
       * on and the window blank, a new purchase refuses `market.refund_window_unset`. MARKET_RELEASE_SWEEP_SECONDS is
       * how often the sweep releases held purchases whose window ended; with the switch on and it blank, a new purchase
       * refuses `market.release_sweep_unset`, since nothing would ever release it. MARKET_REFUND_POLICY is the owner's
       * refund policy ('seller_full': the seller refunds the whole price once inside the window); blank, a refund request
       * and a refund refuse `owner.decision` and the purchase stays held.
       */
      MARKET_PURCHASE_HOLD: blankAsAbsent(z.enum(['on', 'off']).optional()),
      MARKET_REFUND_WINDOW_SECONDS: blankAsAbsent(z.coerce.number().int().min(1).max(31_536_000).optional()),
      MARKET_RELEASE_SWEEP_SECONDS: blankAsAbsent(z.coerce.number().int().min(1).max(86_400).optional()),
      MARKET_REFUND_POLICY: blankAsAbsent(z.enum(['seller_full']).optional()),

      /**
       * svc-trade's internal address: a signal provider's own fill count (CB-bots-api-signal-05). Blank, every signal
       * publish refuses `market.provider_record_unavailable`; no record is guessed.
       */
      TRADE_URL: z.string().url().optional(),

      /**
       * J-copy-bots-otc-22, the owner's signal provider criteria, with no default: the lowest verification tier a provider
       * holds, and the fewest fills of their own orders (their track record). Either blank, every signal publish refuses
       * `market.provider_criteria_not_set`.
       */
      MARKET_SIGNAL_PROVIDER_MIN_TIER: blankAsAbsent(z.enum(['basic', 'full', 'institutional']).optional()),
      MARKET_SIGNAL_PROVIDER_MIN_FILLS: blankAsAbsent(z.coerce.number().int().min(1).max(1_000_000).optional()),

      /**
       * MC-market-03, the owner's listing review criteria, with no default: free-text items separated by `|`, shown to
       * the founders beside the review queue. Blank, the queue waits and every review decision refuses
       * `market.review_criteria_unset`. No criterion here may rank or admit a listing by returns.
       */
      MARKET_LISTING_REVIEW_CRITERIA: blankAsAbsent(z.string().max(4_000).optional()),
    }),
  );

export type MarketEnv = z.infer<typeof schema>;
export const env: MarketEnv = loadEnv(schema);
