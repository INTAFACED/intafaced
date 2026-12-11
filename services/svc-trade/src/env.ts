import { z } from 'zod';
import { edgeEnvSchema, internalServiceEnvSchema, loadEnv, s2sEnvSchema, serviceEnvSchema } from '@intafaced/config';
import { parseCustodyLayer, resolveOwnOrderBook } from '@intafaced/ledger-client';
import { parseOwnerIntegerEnv } from './owner-int-env.js';
import { COIN_FACTS_SOURCES } from './market-facts/coin-facts.js';
import { HEADLINES_SOURCES } from './market-facts/headlines.js';
import { OPTION_QUOTE_SOURCES } from './spot/options-outside-quotes.js';

const schema = serviceEnvSchema
  .merge(edgeEnvSchema)
  .merge(internalServiceEnvSchema)
  .merge(s2sEnvSchema)
  .merge(
    z.object({
      SERVICE_NAME: z.string().default('svc-trade'),

      TRADE_USER_VENUE_URL: z.string().default(''),
      TRADE_USER_VENUE_URLS: z.string().default(''),
      TRADE_USER_VENUE_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).default(5_000),
      TRADE_USER_VENUE_BUILDER_ADDRESS: z.string().default(''),
      TRADE_USER_VENUE_BUILDER_FEE_BPS: z.string().default(''),
      /**
       * J-derivatives-12 #5, NO DEFAULT: the verification level (`basic`, `full` or `institutional`) an account needs for the
       * venue's perpetuals (src/venue/venue-eligibility.ts). Blank: the eligible list is empty with
       * `trade.venue_eligibility_level_unset` named, and every new perpetual position refuses with it.
       */
      TRADE_USER_VENUE_ELIGIBILITY_LEVEL: z.string().default(''),
      /**
       * J-agents-21 agent account, NO DEFAULT: the most any person's agent-account cap may be, a decimal in
       * TRADE_AGENT_ACCOUNT_ASSET. Blank refuses every create `agents.account_ceiling_unset` (src/venue/agent-account.ts).
       */
      TRADE_AGENT_ACCOUNT_CEILING: z.string().default(''),
      /** NO DEFAULT: the one asset an agent account is funded in and its cap counted in. Blank refuses `agents.account_asset_unset`. */
      TRADE_AGENT_ACCOUNT_ASSET: z.string().default(''),
      /**
       * NO DEFAULT, a secret the owner sets: the seed the venue agent keys INTAFACED holds derive from
       * (src/venue/agent-key.ts). Blank refuses every create `agents.agent_key_unset`.
       */
      TRADE_AGENT_KEY_SEED: z.string().default(''),
      TRADE_PROTECTION_ENGINE_INTERVAL_MS: z.string().default(''),
      /**
       * External: How often the venue balance watch (J-cex-spot-15 #9) reads every watched account, in milliseconds. Blank or not all
       * digits: as often as the protection engine; `0`: the watch is off. A venue that limits reads by weight a minute (Hyperliquid's test network: 1200 per IP) needs a
       * slower watch than the TEST venue, as each reading costs it two balance reads per account.
       */
      TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS: z.string().default(''),
      TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE: z.string().default(''),
      /**
       * NO DEFAULT owner value: the margin-use levels in percent (`80,90`) at which every linked venue account's margin use
       * (used margin over equity) sends one in-app warning per crossing, on by default (src/venue/margin-use-watch.ts).
       * Blank: no margin-use warning is judged, and Home's trade read refuses `trade.margin_use_levels_unset`.
       */
      TRADE_MARGIN_USE_WARN_LEVELS: z.string().default(''),
      /** NO DEFAULT drain bound: the largest notional of one agent order. Blank refuses every agent order `agents.order_bound_unset`. */
      TRADE_AGENT_MAX_ORDER_NOTIONAL: z.string().default(''),
      /** NO DEFAULT drain bound: the worst price an agent order may name, bps from the mark. Blank refuses `agents.price_bound_unset`. */
      TRADE_AGENT_WORST_PRICE_BPS: z.string().default(''),
      /** NO DEFAULT drain bound: the markets an assistant may trade, comma-separated venue symbols. Blank refuses `agents.markets_unset`. */
      TRADE_AGENT_MARKETS: z.string().default(''),
      /**
       * NO DEFAULT (J-agents-21 #16): the highest leverage cap a person may set on an agent account, whole times ("5" is
       * 5x). Blank refuses every leverage cap `agents.limit_ceiling_unset`. The per-order cap's ceiling is
       * TRADE_AGENT_MAX_ORDER_NOTIONAL.
       */
      TRADE_AGENT_MAX_LEVERAGE: z.string().default(''),
      /**
       * NO DEFAULT (J-agents-21 #16): the highest daily-loss cap a person may set on an agent account, a decimal in
       * TRADE_AGENT_ACCOUNT_ASSET. Blank refuses every daily-loss cap `agents.limit_ceiling_unset`.
       */
      TRADE_AGENT_MAX_DAILY_LOSS: z.string().default(''),
      /**
       * Owner value: the largest page of GET /api/v1/venue/orders (J-developer-05 #6), a whole number 1 to 1000. Blank
       * refuses every list `trade.venue_orders_page_max_unset`, never a guessed page size.
       */
      TRADE_USER_VENUE_ORDERS_PAGE_MAX: z.string().default(''),
      TRADE_BUILDER_FEE_POSTER: z.enum(['on', 'off']).default('on'),
      TRADE_BUILDER_FEE_POSTER_INTERVAL_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(10_000),
      TRADE_BUILDER_FEE_POSTER_ACCOUNTS_PER_MINUTE: z.string().default(''),
      TRADE_BUILDER_FEE_RECON_INTERVAL_MS: z.coerce.number().int().min(10_000).max(86_400_000).default(300_000),
      TRADE_BUILDER_FEE_RECON_ACCOUNTS_PER_MINUTE: z.string().default(''),
      TRADE_BUILDER_MODE_CHECK_INTERVAL_MS: z.coerce.number().int().min(1_000).max(86_400_000).default(60_000),
      /**
       * J-ops-console-28 (owner value): the named contact an alert goes to when our builder address leaves the mode a venue
       * requires to accrue builder fees. Blank: the console still shows the modes, and alerting refuses
       * `trade.builder_mode_alert_contact_unset`; no alert is recorded.
       */
      TRADE_BUILDER_MODE_ALERT_CONTACT: z.string().default(''),
      TRADE_BUILDER_FEE_COLLECT: z.enum(['on', 'off']).default('on'),
      TRADE_BUILDER_FEE_COLLECT_INTERVAL_MS: z.coerce.number().int().min(1_000).max(86_400_000).default(60_000),
      TRADE_OWN_FUNDS_FLOAT: z.string().default(''),
      TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS: z.string().default(''),
      TRADE_OWN_FUNDS_WALLET: z.string().default(''),
      TRADE_BUILDER_KEY_SEED: z.string().default(''),

      TRADE_USER_VENUE_TEST_LISTINGS: z.string().default(''),
      TRADE_BOTS_VERIFICATION: z.enum(['required', 'off']).optional(),
      TRADE_BOTS_VERIFICATION_LEVEL: z.string().default(''),
      TRADE_OPS_METRICS_WINDOW_SECONDS: z.string().default(''),
      /**
       * J-charts-desk-19 #3 (C-ops-03 (b)): the owner's fallback chart feed sources, a comma list of names
       * (`^[a-z][a-z0-9_-]{0,31}$`, never `primary`). NO DEFAULT: blank or malformed refuses every switch to a fallback
       * `trade.chart_feed.fallback_sources_unset` (admin/chart-feed-controls.ts). A switch back to primary needs no list.
       */
      TRADE_CHART_FEED_FALLBACK_SOURCES: z.string().default(''),
      /**
       * J-charts-desk-19 #4 (C-ops-03 (c)): the most chart control changes one audit export holds, 1 to 1000000. NO DEFAULT:
       * blank refuses `trade.chart_feed.export_row_limit_unset`; more matching rows refuse `trade.chart_feed.export_over_limit`.
       */
      TRADE_CHART_CONTROL_EXPORT_ROW_LIMIT: z.string().default(''),
      TRADE_OPERATOR_SWEEP_ENABLED: z.string().default(''),
      TRADE_OPERATOR_SWEEP_LIMIT: z.string().default(''),
      TRADE_OPERATOR_SWEEP_MIN_AGE_SECONDS: z.string().default(''),
      HTTP_PORT: z.coerce.number().int().default(4004),

      LEDGER_URL: z.string().url().default('http://localhost:4001'),

      IDENTITY_URL: z.string().url().default('http://localhost:4002'),
      BANK_URL: z.string().default(''),
      PROTOCOL_URL: z.string().default(''),
      PROTOCOL_PQ_ACCOUNT_URL: z.string().default(''),
      AGENTS_URL: z.string().default(''),
      CAMPAIGNS_URL: z.string().default(''),
      QUANT_URL: z.string().default(''),
      TRADE_QUANT_LIVE: z.string().default(''),
      /**
       * Owner value: the heartbeat interval a live run's process is watched by, in milliseconds (at least 200). A run with
       * no heartbeat for this long reads unknown and goes to the reconciler. Blank refuses every start
       * quant.heartbeat_interval_unset.
       */
      TRADE_QUANT_LIVE_HEARTBEAT_MS: z.string().default(''),
      IDENTITY_ADMISSION_SECRET: z.string().default(''),

      NOTIFY_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),

      MATCHING_URL: z.string().url().default('http://localhost:4005'),

      TRADE_SPOT_ENABLED: z
        .union([z.boolean(), z.string()])
        .optional()
        .transform((v) =>
          v === undefined ? undefined : typeof v === 'boolean' ? v : !['0', 'false', 'off', 'no'].includes(v.toLowerCase()),
        ),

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

      /**
       * Worst price a market BUY may be funded at, above the best ask.
       *
       * A market buy has no price, so there is no honest amount to hold for it
       * until one is chosen. This is that choice: the order is funded at
       * `bestAsk x (1 + cap)` and submitted to the engine as a marketable IOC
       * LIMIT at exactly that price, so the engine physically cannot fill it above
       * what was held.
       *
       * NO DEFAULT. Blank / unset / non-integer → null; market-buy
       * `protectionPriceFor` refuses `trade.slippage_cap_unset`. Never invent 200.
       */
      TRADE_MARKET_SLIPPAGE_CAP_BPS: z.string().default('').transform(parseOwnerIntegerEnv),

      /**
       * The owner's spread limit for a spot market order on the user's venue, in basis points of the venue's best bid
       * (J-cex-spot-03 #2): a market order is refused while the venue's best ask is further than this above its best bid.
       *
       * NO DEFAULT. Blank / unset / non-integer → null; a venue spot market order then refuses
       * `trade.spread_limit_unset` ("protection not set"), on preview and on prepare. Never invented.
       */
      TRADE_MARKET_SPREAD_LIMIT_BPS: z.string().default('').transform(parseOwnerIntegerEnv),
      /**
       * How far a stop's fired market exit and a reduce-only close on the person's own venue account may cross the
       * market, in bps from the price it is judged on (venue/close-slippage.ts): the one home of the close tolerance.
       * NO DEFAULT. Blank / unset / non-integer → null, and every such close refuses `trade.close_slippage_unset`.
       */
      TRADE_CLOSE_SLIPPAGE_BPS: z.string().default('').transform(parseOwnerIntegerEnv),
      /**
       * The largest order the desk may send at once, without its review (instant placement), as a positive decimal in
       * the market's quote asset (src/venue/user-venue-door.ts `assertInstantOrderCap`). A trader may set a lower one.
       * NO DEFAULT. Blank refuses every instant order `trade.instant_cap_unset`; a reviewed order is untouched.
       */
      TRADE_INSTANT_ORDER_MAX_QUOTE: z.string().default(''),

      /**
       * Cancel-all-after timeouts the owner publishes, in seconds, comma separated (for example "10,30,60").
       *
       * NO DEFAULT. Blank / unset / any non-integer entry → null; arming refuses `trade.cancel_all_after_unset`.
       * Timeout 0 (disarm) is always allowed. Never invent 10 or 120.
       */
      TRADE_CANCEL_ALL_AFTER_TIMEOUTS_SEC: z
        .string()
        .default('')
        .transform((raw) => {
          const parts = raw
            .split(',')
            .map((p) => p.trim())
            .filter((p) => p !== '');
          if (parts.length === 0) return null;
          const values = parts.map((p) => parseOwnerIntegerEnv(p));
          if (!values.every((v): v is number => v !== null && v > 0)) return null;
          return values;
        }),

      TRADE_CANCEL_ALL_AFTER_SWEEP_INTERVAL_MS: z.coerce.number().int().min(1_000).max(60_000).default(5_000),

      TRADE_STANDING_INSTRUCTION_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      TRADE_CONVERT_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(true)
        .transform((v) => (typeof v === 'boolean' ? v : !['0', 'false', 'off', 'no'].includes(v.toLowerCase()))),

      /**
       * House edge shown on convert RFQs, in bps of book notional.
       * Execution still settles through the normal market IOC money path.
       *
       * NO DEFAULT. Blank / unset / non-integer → null; convert quote/execute
       * refuse `trade.convert_spread_unset`. Never invent 10.
       */
      TRADE_CONVERT_SPREAD_BPS: z.string().default('').transform(parseOwnerIntegerEnv),

      /**
       * How long a firm convert quote binds, in milliseconds.
       *
       * NO DEFAULT. Blank / unset / non-integer → null; convert quote/execute
       * refuse `trade.convert_quote_ttl_unset`. Never invent 15000.
       */
      TRADE_CONVERT_QUOTE_TTL_MS: z.string().default('').transform(parseOwnerIntegerEnv),

      /**
       * Convert on the person's own venue account (J-cex-spot-11 #4, src/venue/venue-convert.ts): how long a venue
       * price may be accepted, in milliseconds, before a fresh one must be. The venue holds no price; this is only how
       * long ours is fresh. NO DEFAULT: blank refuses every venue convert quote `trade.convert_window_unset`.
       */
      TRADE_CONVERT_ACCEPT_WINDOW_MS: z.string().default('').transform(parseOwnerIntegerEnv),

      TRADE_ALGO_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(true)
        .transform((v) => (typeof v === 'boolean' ? v : !['0', 'false', 'off', 'no'].includes(v.toLowerCase()))),

      TRADE_ALGO_JOBS_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      TRADE_ALGO_JOBS_INTERVAL_MS: z.coerce.number().int().min(250).max(1_000).default(1_000),

      /**
       * MAY A FUTURES MARKET ACCEPT AN ORDER? (`trade.futures` / D-S-01.)
       *
       * DEFAULT OFF, and off is a product state rather than an outage. With this
       * unset svc-trade boots normally and serves everything it serves today;
       * a futures market is listed, visible, quotable and readable, and an
       * ORDER into one is refused by name with `trade.futures_disabled` — a
       * 403, not a 500 and not a crash-loop. `#883`/`#950` established the
       * distinction: a refusal whose only legal answer is one value is an
       * outage, and this one has a legal answer on both settings.
       *
       * It follows `TRADE_SPOT_ENABLED`'s shape and inverts its DEFAULT, for
       * the reason `TRADE_FUTURES_JOBS_ENABLED` and `TRADE_MM_SEED_ENABLED`
       * already default off: a capability that moves money in a way nobody has
       * yet run in anger must be switched on deliberately, by an operator, and
       * never arrive as a side effect of a deploy.
       *
       * WHAT IT DOES NOT DO, stated because a flag named `FUTURES_ENABLED`
       * invites the assumption that it turns futures on:
       *
       *   · It does not enable FUNDING for any market. That is reserved to the
       *     owner (`docs/adr/2026-08-05-futures-risk-and-mark-law.md`), and
       *     funding still needs `TRADE_FUTURES_JOBS_ENABLED` plus an explicit
       *     `TRADE_FUTURES_FUNDING_MARKET_IDS`.
       *   · It does not name the profit source. `TRADE_FUTURES_PROFIT_SOURCE`
       *     has no default on purpose (`#950`) and this does not supply one.
       *   · It does not RAISE a leverage or margin parameter, and it does not
       *     remove the one ceiling there is. Orders on a futures book are funded
       *     by the same hold as spot (`holdFor` / `assertTradable` in
       *     `spot/risk.ts`), and a MARGIN position opened through
       *     `futures/position-service.ts` is refused above the DIRECTION §1
       *     10× cap (D26-P0-07), or a tighter `TRADE_FUTURES_MAX_LEVERAGE`.
       *     Empty env is 10× in code — not refuse-closed, not a raise.
       *   · It does not lower the mark bar. `DEFAULT_MIN_BEST_LEVEL_NOTIONAL`
       *     still refuses a dust book, which is the whole reason this flag
       *     could be added at all (`c7dfb5e4`, `cc90c2f4`) — and
       *     `DEFAULT_MIN_BEST_LEVEL_BPS_OF_NOTIONAL` now additionally refuses a
       *     book that is real money but thin for the position it would price,
       *     which is what the dust floor alone did not cover.
       *
       * Kill-switch direction, same as spot: OFF stops NEW orders and never
       * stops cancellations. A switch that traps funds is not a safety control.
       */
      TRADE_FUTURES_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      TRADE_FUTURES_TEST_SEED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      /**
       * OPTIONS SETTLEMENT ASSET LAW stamp (trade.options / D26-P0-05).
       *
       * EMPTY BY DEFAULT — and empty is a refusal, not a crash. listMarket with
       * kind=options throws `trade.options_settlement_law_unset` until this is a
       * non-empty opaque string meaning the P0-05 ADR (live set, settlement asset,
       * refuse matrix) is published. The string is NEVER parsed for assets or
       * matrix rows — inventing those is SOCKET §13
       * `socket.options-settlement-asset-law`. Stamp only after the ADR exists.
       */
      TRADE_OPTIONS_SETTLEMENT_ASSET_LAW: z.string().default(''),

      TRADE_OPTIONS_TEST_QUOTES: z.string().default(''),

      /**
       * The paper options starting amount per account (spot/paper-options.ts), a decimal string in the paper contracts'
       * quote asset. An owner value: blank refuses every paper option order and read with
       * `trade.paper_options_balance_unset`. The local stack sets a labelled TEST amount. Paper only: never a real balance.
       */
      TRADE_PAPER_OPTIONS_START_BALANCE: z.string().default(''),

      TRADE_PAPER_OPTIONS_TEST_UNDERLYING_MARKS: z.string().default(''),

      TRADE_OPTIONS_QUOTE_SOURCE: z.enum(OPTION_QUOTE_SOURCES).default(''),

      /**
       * Where the desk's asset panel reads a coin's market cap, supply and description (`facts.coin`,
       * market-facts/coin-facts.ts). Blank refuses every read by name (`trade.coin_facts_source_unset`); `coingecko` reads
       * CoinGecko's public API, which takes no key and no sign-up.
       */
      TRADE_COIN_FACTS_SOURCE: z.enum(COIN_FACTS_SOURCES).default(''),

      /**
       * Where the desk's asset panel reads its Recent headlines (`facts.headlines`, market-facts/headlines.ts). Blank
       * refuses every read by name (`trade.headlines_source_unset`); `rss` reads two news sites' public RSS feeds, which
       * take no key and no sign-up.
       */
      TRADE_HEADLINES_SOURCE: z.enum(HEADLINES_SOURCES).default(''),

      TRADE_OPTIONS_SETTLEMENT_FIXING: z.string().default(''),

      TRADE_OPTIONS_JOBS_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      TRADE_OPTIONS_JOBS_INTERVAL_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(15_000),

      /**
       * Auto delta-hedge owner sockets (R-E6 / PTX-M11-R09 / PX-S08-O11).
       * EMPTY BY DEFAULT — blank target/range/instrument refuse by name.
       * Decimal strings. Never invent 0 / MMP thresholds / a hedge instrument.
       * Does not unlock live listing.
       */
      TRADE_DELTA_HEDGE_TARGET: z.string().default(''),
      TRADE_DELTA_HEDGE_RANGE: z.string().default(''),
      TRADE_DELTA_HEDGE_INSTRUMENT: z.string().default(''),

      /**
       * Quant live-deploy eligibility pin (R-quant / PX-S15).
       * EMPTY BY DEFAULT — blank refuses `trade.quant_live_deploy_unpinned`.
       * Opaque owner string. Never invent eligibility JSON or launch a runtime.
       */
      TRADE_QUANT_LIVE_DEPLOY_PIN: z.string().default(''),

      /**
       * Promotion budget/end (R-promo / PTX-M21-R06 / socket.promotion-law).
       * EMPTY BY DEFAULT — blank budget or end refuses create-promo by name.
       * Decimal-string budget. Never invent rebate bps. Absent funding = no rebate.
       */
      TRADE_PROMO_BUDGET: z.string().default(''),
      TRADE_PROMO_END: z.string().default(''),

      TRADE_FUTURES_SETTLEMENT_FIXING: z.string().default(''),

      TRADE_FUTURES_SETTLE_ASSETS: z.string().default(''),

      /**
       * Futures residual jobs (liquidation scan + funding ticks).
       * Default OFF — must be explicitly enabled. Never invents markets/rates.
       */
      TRADE_FUTURES_JOBS_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      TRADE_FUTURES_CONDITIONAL_JOBS_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      TRADE_FUTURES_CONDITIONAL_JOBS_INTERVAL_MS: z
        .string()
        .default('')
        .transform((raw, ctx) => {
          const s = raw.trim();
          if (s === '') return null;
          const n = Number(s);
          if (!Number.isInteger(n) || n < 1_000 || n > 3_600_000) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'TRADE_FUTURES_CONDITIONAL_JOBS_INTERVAL_MS must be an integer 1000–3600000, or empty (no invented cadence)',
            });
            return z.NEVER;
          }
          return n;
        }),

      TRADE_FUTURES_LIQ_INTERVAL_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(15_000),

      TRADE_FUTURES_LADDER_POLICY: z.string().default(''),

      TRADE_FUTURES_LIQUIDATION_LIMITS: z.string().default(''),

      TRADE_FUTURES_FUNDING_INTERVAL_MS: z
        .string()
        .default('')
        .transform((raw, ctx) => {
          const s = raw.trim();
          if (s === '') return null;
          const n = Number(s);
          if (!Number.isInteger(n) || n < 60_000 || n > 86_400_000) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'TRADE_FUTURES_FUNDING_INTERVAL_MS must be an integer 60000–86400000, or empty (no invented 8h schedule)',
            });
            return z.NEVER;
          }
          return n;
        }),

      TRADE_FUTURES_FUNDING_COMPUTER_POLL_MS: z
        .string()
        .default('')
        .transform((raw, ctx) => {
          const s = raw.trim();
          if (s === '') return null;
          const n = Number(s);
          if (!Number.isInteger(n) || n < 1_000 || n > 86_400_000) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: 'TRADE_FUTURES_FUNDING_COMPUTER_POLL_MS must be an integer 1000–86400000, or empty (computer not scheduled)',
            });
            return z.NEVER;
          }
          return n;
        }),

      TRADE_FUTURES_FUNDING_MARKET_IDS: z.string().default(''),

      /**
       * Absolute max |period funding rate| as a positive decimal string
       * (same units as published rates — absolute, not bps).
       *
       * NO DEFAULT. The product ceiling is owner residual D2
       * (`docs/BUILD-STOP-TRADE-2026-08-08.md`). Inventing e.g. "0.01" here
       * would dress an interim number as law.
       *
       * Empty: publish + settlement refuse rate application (fail-closed).
       * Non-empty funding market list without this set: boot fails.
       * See `futures/funding-rate-bound.ts`.
       */
      TRADE_FUTURES_FUNDING_MAX_ABS_RATE: z.string().default(''),

      /**
       * THE ACCOUNT REALISED FUTURES PROFIT IS PAID FROM: the futures clearing
       * pot that realised losses fill (docs/adr/2026-10-20-futures-matched-traders.md).
       * What it cannot cover yet is owed, not refused (`futures/futures-payouts.ts`).
       *
       * `ownerType:ownerId:kind[:purpose]`, i.e. `house:futures-loss:available`.
       *
       * NO DEFAULT, and that is the decision. `futuresRealizeProfit` used to
       * draw on a fee pot with no ceiling — a house account is not an insurance
       * fund and a fee balance is not a risk budget. Which account funds profit,
       * and how it is capitalised, is a fee and revenue recipe and an owner
       * decision (`docs/adr/2026-08-05-futures-risk-and-mark-law.md`,
       * `DIRECTION` §8 item 6). A default here would BE that decision, made
       * silently by whoever wrote this line.
       *
       * Unset, the service refuses to boot rather than picking a pot. See
       * `futures/profit-source.ts`.
       */
      TRADE_FUTURES_PROFIT_SOURCE: z.string().default(''),

      TRADE_FUTURES_MAX_LEVERAGE: z.string().default(''),

      TRADE_FUTURES_MATCHING_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      /**
       * The futures collateral haircut, in whole bps of posted cash (0 to 10000). An opening order's hold, and an at-mark
       * open, must fit inside the account's posted cash less this cut. NO DEFAULT — empty refuses an opening order with
       * `trade.haircut_unset`, and the Collateral read shows "haircut not set". Read by futures/haircut-credit.ts.
       */
      TRADE_COLLATERAL_HAIRCUT_BPS: z.string().default(''),

      /**
       * The futures price band (slice 6): a decimal fraction of the mark, for example 0.05 for five per cent either
       * side. EMPTY BY DEFAULT — and empty refuses a matched futures order with `trade.futures_price_band_unset`.
       * The number is the owner's; a value that is not a fraction strictly between 0 and 1 fails boot.
       */
      TRADE_FUTURES_PRICE_BAND: z.string().default(''),

      /**
       * Market-maker seed job (trade.mm-bot residual).
       * Default OFF — ops must enable + fund pot + set markets + mids.
       * Never invents mid or market list.
       */
      TRADE_MM_SEED_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      TRADE_MM_SEED_INTERVAL_MS: z.coerce.number().int().min(5_000).max(3_600_000).optional(),

      TRADE_MM_SEED_MARKETS: z.string().default(''),

      TRADE_MM_SEED_MIDS: z.string().default(''),

      /**
       * When true, after env mid map miss, try public venue book mid
       * (same venue id + symbol map as TRADE_VENUE_MARK_*). Default OFF.
       * Never invents if venue down / unmapped / empty book.
       */
      TRADE_MM_SEED_MID_FROM_VENUE: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      /**
       * First-level half-spread from mid, in bps. NO DEFAULT. Blank / unset /
       * non-integer → null; seed refuses `trade.mm_seed_bps_unset`. Never invent 10.
       */
      TRADE_MM_SEED_HALF_SPREAD_BPS: z.string().default('').transform(parseOwnerIntegerEnv),
      /**
       * Extra bps between successive seed levels. NO DEFAULT. Blank / unset /
       * non-integer → null; seed refuses `trade.mm_seed_bps_unset`. Never invent 10.
       */
      TRADE_MM_SEED_STEP_BPS: z.string().default('').transform(parseOwnerIntegerEnv),
      TRADE_MM_SEED_LEVELS: z.coerce.number().int().min(1).max(50).default(3),
      TRADE_MM_SEED_QTY: z.string().default('1'),

      TRADE_MM_SEED_STATE_PATH: z.string().default('.data/mm-seed-last-run.json'),

      TRADE_FUTURES_INDEX_SPOT_MARKETS: z.string().default(''),

      /**
       * Venue fabric mark source (A-TRADE-VENUE-1 / venue.aggregation).
       * Empty (default) = off — marks fall back to matching depth mid only.
       * Known ids: `binance-spot`, `bybit-spot`, `okx-spot` — PUBLIC MarketDataAdapters,
       * none holding a credential.
       * Unknown id → no adapter (refuse invent). Never invents mid.
       */
      TRADE_VENUE_MARK_VENUE: z.string().default(''),

      TRADE_VENUE_MARK_SYMBOLS: z.string().default(''),

      TRADE_VENUE_MARK_STREAM: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      /**
       * Spot candle materialization job (A-TRADE-SPOT-1).
       * Default OFF — REST OHLCV always reads live fills; this job only
       * copies closed non-seeded buckets into trade.spot_candles.
       * Never invents empty candles, a market list, 1m, or 500.
       */
      TRADE_CANDLE_JOBS_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      TRADE_CANDLE_JOBS_INTERVAL_MS: z.coerce.number().int().min(5_000).max(3_600_000).default(60_000),

      TRADE_CANDLE_JOBS_MARKET_IDS: z.string().default(''),

      /**
       * Comma-separated timeframes (e.g. `1m,1h`). Invalid tokens dropped.
       * NO DEFAULT. Blank / unset → []; enabled + markets refuse
       * `trade.candle_jobs_timeframes_unset`. Never invent 1m. Owner may set `1m`.
       */
      TRADE_CANDLE_JOBS_TIMEFRAMES: z.string().default(''),

      /**
       * Max closed buckets per market/timeframe per tick.
       * NO DEFAULT. Blank / unset / non-integer → null; enabled + markets
       * refuse `trade.candle_jobs_limit_unset`. Never invent 500. Owner may set 500.
       */
      TRADE_CANDLE_JOBS_LIMIT: z.string().default('').transform(parseOwnerIntegerEnv),

      /**
       * Trailing-stop mark pump. Default OFF. Reads a mark from the market's own book and posts it to svc-matching,
       * which walks that market's trailing stops. Never invents a market list, a tick rate or a mark.
       */
      TRADE_TRAILING_MARK_JOBS_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      /**
       * Tick interval in ms. NO DEFAULT. Blank / unset / non-integer → null; enabled + markets refuse
       * `trade.trailing_mark_jobs_interval_unset`. Never invent a tick rate.
       */
      TRADE_TRAILING_MARK_JOBS_INTERVAL_MS: z.string().default('').transform(parseOwnerIntegerEnv),

      TRADE_TRAILING_MARK_JOBS_MARKET_IDS: z.string().default(''),

      /**
       * Fee tier snapshot check interval in ms (fee-tier-jobs.ts). NO DEFAULT: blank → the job is not scheduled, no
       * snapshot runs and every tier stays where the last one left it. The snapshot time itself is the owner's, in
       * the fee schedule's `tierProgram`.
       */
      TRADE_FEE_TIER_JOBS_INTERVAL_MS: z.string().default('').transform(parseOwnerIntegerEnv),

      /**
       * Owner value (RC-cex-spot-05; J-cex-spot-15 #10): how often book snapshots are captured for downloadable
       * historical datasets, in ms. NO DEFAULT: blank refuses `trade.history_book_interval_unset` and builds no book
       * snapshot dataset.
       */
      TRADE_HISTORY_BOOK_INTERVAL_MS: z.string().default('').transform(parseOwnerIntegerEnv),

      TRADE_HISTORY_JOBS_INTERVAL_MS: z.string().default('').transform(parseOwnerIntegerEnv),

      /**
       * The key VIP application proof files are encrypted with (spot/vip-applications.ts): 32 bytes as base64 or 64 hex
       * characters. NO DEFAULT: blank or malformed → every application refuses `vip.proof_key_unset`; no key is improvised.
       */
      TRADE_VIP_PROOF_KEY: z.string().default(''),

      TRADE_RECONCILE_JOBS_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      TRADE_RECONCILE_JOBS_INTERVAL_MS: z.coerce.number().int().min(5_000).max(3_600_000).default(60_000),

      TRADE_HOLD_UNKNOWN_SWEEP_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(true)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      TRADE_HOLD_UNKNOWN_SWEEP_INTERVAL_MS: z.coerce.number().int().min(5_000).max(3_600_000).default(60_000),

      TRADE_HOLD_UNKNOWN_TAKER_MAX_AGE_MS: z.coerce.number().int().min(1_000).max(600_000).default(30_000),

      /**
       * OTC RFQ desk law (trade.otc / D-S-02). JSON or empty.
       *
       * Empty (default) = unpublished → refuse-closed. Never invent spread bps,
       * min stake, or principal-vs-maker — DIRECTION §8 owner-only.
       * Published shape: {"published":true,"spreadBps":N,"minStake":"…","counterparty":"platform"|"maker","quoteTtlMs":30000,"maxMidAgeSeconds":N}
       * maxMidAgeSeconds is required when published — never invent mid freshness.
       */
      TRADE_OTC_DESK_LAW: z.string().default(''),
      TRADE_OTC_MAKER_DIRECTORY: z.string().default(''),

      TRADE_OTC_MIDS: z.string().default(''),

      /**
       * When true, OTC quotes source mid from the same public venue adapter as
       * TRADE_VENUE_MARK_VENUE. Default OFF. With TRADE_VENUE_MARK_STREAM also
       * on, uses the same MaintainedBook port as futures marks / MM (desynced
       * → null). Never invents if venue down / unmapped / empty book. Boot
       * TRADE_OTC_MIDS is not mixed in when this is on.
       */
      TRADE_OTC_MID_FROM_VENUE: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      TRADE_OTC_VENUE_SYMBOLS: z.string().default(''),
      TRADE_OTC_CONVERT_BOUNDS: z.string().default(''),

      /**
       * Copy fee-share law (trade.copy / D-S-03 / D26-P0-02). JSON or empty.
       *
       * Empty (default) = unpublished → refuse-closed. Never invent
       * leader_share_bps / caps / decay — DIRECTION §8 owner-only.
       * Published shape: {"published":true,"leaderShareBps":N,"earningsCapPerFollower":"…",
       * "decayRoundTrips":N,"decayShareBps":N}
       */
      TRADE_COPY_FEE_SHARE_LAW: z.string().default(''),

      /**
       * Copy jurisdiction allowlist (trade.copy / D-S-03 / D26-P0-15).
       *
       * Empty (default) = unpublished → follow refuses. Never invent a second
       * list in callers (adr/2026-08-15-copy-jurisdiction-refuse-closed.md).
       * Counsel has not supplied a served-region list; `.env.example` and
       * compose therefore remain blank.
       * Published shape: {"published":true,"allowedRegions":["…"]}
       * Published empty array = serve none (still fail closed).
       */
      TRADE_COPY_JURISDICTION_LAW: z.string().default(''),

      /**
       * Verification level a follower needs to copy (CB-copy-03): basic, full or institutional.
       *
       * Empty (default) = unset → every Start copying refuses `trade.copy_tier_unset`.
       * Owner and compliance content. Never invent a level.
       */
      TRADE_COPY_MIN_TIER: z.string().default(''),

      /**
       * How long, in whole seconds (0 to one year), a rejected lead applicant waits from the decision before applying
       * again (CB-copy-12, J-copy-bots-otc-10 #4).
       *
       * Empty (default) = unset → every new application after a rejection refuses `trade.copy_lead_reapply_wait_unset`.
       * Owner value. Never invent a wait; blank never means no wait.
       */
      TRADE_COPY_LEAD_REAPPLY_WAIT_SECONDS: z.string().default(''),

      /**
       * The least USDC a lead applicant's own venue account must hold, as the venue reports it, in a decimal string
       * (CB-copy-12, J-copy-bots-otc-04 #1). Read from the account the person's own wallet signed for through the
       * user-venue door; INTAFACED holds none of it.
       *
       * Empty (default) = unset → every application to lead refuses `trade.copy_lead_balance_threshold_unset`.
       * Owner value. Never invent a threshold; blank never means zero.
       */
      TRADE_COPY_LEAD_MIN_VENUE_USDC: z.string().default(''),

      TRADE_COPY_LEAD_MISSION_MIN_USDC: z.string().default(''),

      TRADE_COPY_LEAD_DAILY_BUY_CAP: z.string().default(''),

      TRADE_COPY_LEAD_PAIR_HOLDING_LIMITS: z.string().default(''),

      /**
       * The smallest most-in-total a follow may have, in the quote asset (CB-copy-06, J-copy-bots-otc-02 #2).
       *
       * Empty (default) = unset → every Start copying refuses `trade.copy_min_not_set`. Owner value. Never invent one.
       */
      TRADE_COPY_MIN_INVESTMENT: z.string().default(''),

      TRADE_COPY_DAY_START_UTC_OFFSET_MINUTES: z.string().default(''),

      TRADE_SIGNAL_MAX_ALERT_AGE_SECONDS: z.string().default(''),

      TRADE_SIGNAL_WEBHOOK_DAYS: z.string().default(''),

      /**
       * How often the limit-convert sweep prices each waiting limit convert (J-cex-spot-11 #8). Blank (default): no
       * sweep runs, and placing a limit convert refuses `trade.convert_limit_unset`; nothing is ever held unwatched.
       */
      TRADE_CONVERT_LIMIT_SWEEP_INTERVAL_MS: z
        .string()
        .default('')
        .refine((raw) => {
          if (raw.trim() === '') return true;
          const n = parseOwnerIntegerEnv(raw);
          return n !== null && n >= 250 && n <= 60_000;
        }, 'blank, or a whole number of milliseconds from 250 to 60000')
        .transform(parseOwnerIntegerEnv),

      TRADE_COPY_MIRROR_SWEEP_INTERVAL_MS: z.coerce.number().int().min(250).max(60_000).default(2_000),

      /**
       * Copy lead-page metric definitions (CB-copy-02). JSON or empty.
       *
       * Empty (default) = unpublished → every metric on a lead page reads
       * "Not set by the platform". Never invent what a metric means.
       * Published shape: {"published":true,"version":"…","definitions":{"publishedReturn":"…","maximumDrawdown":"…"}}
       * Keys: publishedReturn, maximumDrawdown, winRate, sharpeRatio. The text is owner content.
       */
      TRADE_COPY_METRIC_DEFINITIONS: z.string().default(''),

      /**
       * Spot maker/taker fee/rebate schedule (PTX-M21). JSON or empty.
       *
       * Empty (default) = unpublished → preview and place/fill refuse.
       * Never invent bps. Magnitudes are owner-only. Listing row 10/20 is not
       * a schedule.
       * Published shape: {"published":true,"version":"…","makerBps":"10","takerBps":"20"}
       * Bps are decimal strings of integer 0..9999 — never a JSON number.
       */
      TRADE_FEE_SCHEDULE: z.string().default(''),

      /**
       * The API hosts the developer portal publishes (developer-portal-rest.ts). JSON or empty, for example
       * {"rest":{"production":"api.example.test","sandbox":"…"},"fix":{"production":"fix.example.test:9878"}}.
       *
       * NO DEFAULT. Empty → GET /developer-portal/hosts refuses trade.developer_hosts_unset and every host reads
       * "host not set". A host left out reads "host not set" on its own. Malformed refuses boot. Never invent a host.
       */
      TRADE_DEVELOPER_HOSTS: z.string().default(''),

      /**
       * The stream endpoint hosts the WebSocket developer page publishes (developer-portal-rest.ts, J-developer-09 #1):
       * JSON or empty, {"public":{"primary":"stream.example.test","failover":"…"},"private":{…},"business":{…}}.
       *
       * NO DEFAULT. Empty → GET /developer-portal/stream-hosts refuses trade.developer_stream_hosts_unset and every host
       * reads "host not set". A host left out reads "host not set" on its own. Malformed refuses boot. Never invent a host.
       */
      TRADE_DEVELOPER_STREAM_HOSTS: z.string().default(''),

      /**
       * The market data terms per product the developer portal publishes (developer-portal-rest.ts). JSON or empty:
       * {"ticker":{"entitlement":"…","redistribution":"…","retention":"…","privacy":"…","commercial":"…"},…}.
       *
       * NO DEFAULT. Empty → GET /developer-portal/data-terms refuses trade.developer_data_terms_unset and every term
       * reads "not set". A product left out reads "not set". Malformed refuses boot. The text is owner content.
       */
      TRADE_DEVELOPER_DATA_TERMS: z.string().default(''),

      /**
       * The rule for the regional hosts the developer portal states under its base-address table (developer-portal-rest.ts):
       * plain text, who may use a regional host and when.
       *
       * NO DEFAULT. Empty → GET /developer-portal/regional-rule refuses trade.developer_regional_rule_unset and the page says
       * the rule waits for the owner. Longer than 1000 characters refuses boot. The text is owner content.
       */
      TRADE_DEVELOPER_REGIONAL_RULE: z.string().default(''),

      /**
       * The bot policy the developer portal publishes (developer-portal-rest.ts; J-cex-spot-15 #3): plain text, what
       * automated trading through the API the platform permits and on what terms.
       *
       * NO DEFAULT. Empty → GET /developer-portal/bot-policy refuses trade.developer_bot_policy_unset and the page reads
       * "Bot policy: not yet published"; nothing claims a bot is permitted. Longer than 4000 characters refuses boot.
       * The text is owner content.
       */
      TRADE_DEVELOPER_BOT_POLICY: z.string().default(''),

      TOKEN_URL: z.string().url().default('http://localhost:4003'),
    }),
  )
  .transform((raw, ctx) => {
    const book = resolveOwnOrderBook('TRADE_SPOT_ENABLED', raw.TRADE_SPOT_ENABLED, raw.LEDGER_CUSTODY_LAYER);
    if ('refusal' in book) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['TRADE_SPOT_ENABLED'], message: book.refusal });
      return z.NEVER;
    }
    return { ...raw, TRADE_SPOT_ENABLED: book.enabled };
  });

export const tradeEnvSchema = schema;
export const env = loadEnv(schema);
export type Env = typeof env;
