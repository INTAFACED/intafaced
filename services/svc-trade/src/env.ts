import { z } from 'zod';
import { edgeEnvSchema, internalServiceEnvSchema, loadEnv, s2sEnvSchema, serviceEnvSchema } from '@intafaced/config';
import { parseOwnerIntegerEnv } from './owner-int-env.js';
import { BIG_DATES_SOURCES } from './market-facts/big-dates.js';
import { COIN_FACTS_SOURCES } from './market-facts/coin-facts.js';
import { DAY_RATES_SOURCES } from './market-facts/day-rates.js';

/**
 * How often a job of ours looks. Nobody has to decide it: blank is the pace the beta runs at, which stays inside what the exchange lets one
 * address ask in a minute. `0` stops the job, and the service says so when it starts.
 */
const pace = (usual: number) =>
  z
    .string()
    .default('')
    .transform((raw, ctx) => {
      const text = raw.trim();
      if (text === '') return usual;
      if (/^\d{1,9}$/.test(text)) return Number(text);
      ctx.addIssue({ code: 'custom', message: 'is a whole number of milliseconds, 0 for off, or blank' });
      return z.NEVER;
    });

export const tradeEnvSchema = serviceEnvSchema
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
      TRADE_USER_VENUE_SALE_FEE_BPS: z.string().default(''),
      TRADE_USER_VENUE_WAITING_FEE_BPS: z.string().default(''),
      /** NO DEFAULT: our referral at the exchange. It belongs to an address that is no builder of ours: one that is both can't tell its two incomes apart. Blank: nobody is asked. */
      TRADE_USER_VENUE_REFERRAL_CODE: z.string().default(''),
      /** J-derivatives-12 #5, NO DEFAULT: the verification level (`basic`, `full` or `institutional`) an account needs for the venue's perpetuals (src/venue/venue-eligibility.ts). Blank: the eligible list is empty with `trade.venue_eligibility_level_unset` named, and every new perpetual position refuses with it. */
      TRADE_USER_VENUE_ELIGIBILITY_LEVEL: z.string().default(''),
      /** J-agents-21 agent account, NO DEFAULT: the most any person's agent-account cap may be, a decimal in TRADE_AGENT_ACCOUNT_ASSET. Blank refuses every create `agents.account_ceiling_unset` (src/venue/agent-account.ts). */
      TRADE_AGENT_ACCOUNT_CEILING: z.string().default(''),
      /** NO DEFAULT agents.account_asset_unset */
      TRADE_AGENT_ACCOUNT_ASSET: z.string().default(''),
      /** NO DEFAULT agents.agent_key_unset */
      TRADE_AGENT_KEY_SEED: z.string().default(''),
      /** Everything that guards a trade on a person's own account: the stop that follows a fill, trailing stops, their own daily limit, a profit lock, and what tells them. */
      TRADE_PROTECTION_ENGINE_INTERVAL_MS: pace(1_000),
      /** External: Hyperliquid's test network limits reads to 1200 weight a minute per IP. */
      TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS: pace(15_000),
      TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE: z.string().default('8'),
      /** How long the week's profit that a profit lock read stands before it is read again (src/venue/profit-lock.ts). 0 reads it on every pass. */
      TRADE_PROFIT_LOCK_READ_EVERY_MS: z.coerce.number().int().min(0).default(300_000),
      /** How often one listed market's day of hourly candles is read ahead (src/venue/venue-day-lines.ts). Blank reads none ahead. */
      TRADE_VENUE_DAY_LINES_PACE_MS: z.string().default(''),
      /** NO DEFAULT trade.wallet_watch_unset */
      TRADE_WALLET_WATCH_RPC_URL: z.string().default(''),
      /** NO DEFAULT trade.wallet_watch_unset */
      TRADE_WALLET_WATCH_CHAIN_ID: z.string().default(''),
      /** NO DEFAULT trade.wallet_watch_unset */
      TRADE_WALLET_WATCH_TOKENS: z.string().default(''),
      /** NO DEFAULT trade.wallet_watch_unset */
      TRADE_WALLET_WATCH_CONFIRMATIONS: z.string().default(''),
      /** NO DEFAULT trade.margin_use_levels_unset */
      TRADE_MARGIN_USE_WARN_LEVELS: z.string().default(''),
      /** NO DEFAULT agents.order_bound_unset */
      TRADE_AGENT_MAX_ORDER_NOTIONAL: z.string().default(''),
      /** NO DEFAULT agents.price_bound_unset */
      TRADE_AGENT_WORST_PRICE_BPS: z.string().default(''),
      /** NO DEFAULT agents.markets_unset */
      TRADE_AGENT_MARKETS: z.string().default(''),
      /** NO DEFAULT agents.limit_ceiling_unset */
      TRADE_AGENT_MAX_LEVERAGE: z.string().default(''),
      /** NO DEFAULT agents.limit_ceiling_unset */
      TRADE_AGENT_MAX_DAILY_LOSS: z.string().default(''),
      /** Owner value: the largest page of GET /api/v1/venue/orders (J-developer-05 #6), a whole number 1 to 1000. Blank refuses every list `trade.venue_orders_page_max_unset`, never a guessed page size. */
      TRADE_USER_VENUE_ORDERS_PAGE_MAX: z.string().default(''),
      TRADE_BUILDER_FEE_POSTER: z.enum(['on', 'off']).default('on'),
      TRADE_BUILDER_FEE_POSTER_INTERVAL_MS: z.coerce.number().int().min(1_000).max(3_600_000).default(30_000),
      TRADE_BUILDER_FEE_POSTER_ACCOUNTS_PER_MINUTE: z.string().default('3'),
      TRADE_BUILDER_FEE_RECON_INTERVAL_MS: z.coerce.number().int().min(10_000).max(86_400_000).default(3_600_000),
      TRADE_BUILDER_FEE_RECON_ACCOUNTS_PER_MINUTE: z.string().default('2'),
      TRADE_BUILDER_MODE_CHECK_INTERVAL_MS: z.coerce.number().int().min(1_000).max(86_400_000).default(60_000),
      /** J-ops-console-28 (owner value): the named contact an alert goes to when our builder address leaves the mode a venue requires to accrue builder fees. Blank: the console still shows the modes, and alerting refuses `trade.builder_mode_alert_contact_unset`; no alert is recorded. */
      TRADE_BUILDER_MODE_ALERT_CONTACT: z.string().default(''),
      TRADE_BUILDER_FEE_COLLECT: z.enum(['on', 'off']).default('on'),
      TRADE_BUILDER_FEE_COLLECT_INTERVAL_MS: z.coerce.number().int().min(1_000).max(86_400_000).default(60_000),
      TRADE_OWN_FUNDS_FLOAT: z.string().default(''),
      TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS: z.string().default(''),
      TRADE_OWN_FUNDS_WALLET: z.string().default(''),
      /** Where our wallet is read, and which coin there: `<chain id>:<0xcoin>:<decimals>`. Blank: what it holds is unknown, and that is said. */
      TRADE_OWN_FUNDS_WALLET_RPC_URL: z.string().default(''),
      TRADE_OWN_FUNDS_WALLET_COIN: z.string().default(''),
      /** What we put there ourselves and no fee of ours explains, in USDC. Blank: nothing. */
      TRADE_OWN_FUNDS_PUT_IN_VENUE: z.string().default(''),
      TRADE_OWN_FUNDS_PUT_IN_WALLET: z.string().default(''),
      TRADE_BUILDER_KEY_SEED: z.string().default(''),

      TRADE_USER_VENUE_TEST_LISTINGS: z.string().default(''),
      /** J-charts-desk-19 #3 (C-ops-03 (b)): the owner's fallback chart feed sources, a comma list of names (`^[a-z][a-z0-9_-]{0,31}$`, never `primary`). NO DEFAULT: blank or malformed refuses every switch to a fallback `trade.chart_feed.fallback_sources_unset` (admin/chart-feed-controls.ts). A switch back to primary needs no list. */
      TRADE_CHART_FEED_FALLBACK_SOURCES: z.string().default(''),
      /** J-charts-desk-19 #4 (C-ops-03 (c)): the most chart control changes one audit export holds, 1 to 1000000. NO DEFAULT:
       * NO DEFAULT trade.chart_feed.export_row_limit_unset */
      TRADE_CHART_CONTROL_EXPORT_ROW_LIMIT: z.string().default(''),
      HTTP_PORT: z.coerce.number().int().default(4004),

      LEDGER_URL: z.string().url().default('http://localhost:4001'),

      IDENTITY_URL: z.string().url().default('http://localhost:4002'),
      /** The switch for partner desks: where svc-partner-desk answers. Blank: off, and no order carries a leader's part (src/partner-desk/). */
      TRADE_PARTNER_DESK_URL: z.union([z.literal(''), z.string().url()]).default(''),
      /** A secret for these calls alone, where svc-partner-desk isn't trusted with the one every service has. Blank: that one is used. */
      TRADE_PARTNER_DESK_SECRET: z.string().default(''),
      BANK_URL: z.string().default(''),
      PROTOCOL_URL: z.string().default(''),
      PROTOCOL_PQ_ACCOUNT_URL: z.string().default(''),
      AGENTS_URL: z.string().default(''),
      TRADE_QUANT_LIVE: z.string().default(''),
      /** Owner value: the heartbeat interval a live run's process is watched by, in milliseconds (at least 200). A run with no heartbeat for this long reads unknown and goes to the reconciler. Blank refuses every start quant.heartbeat_interval_unset. */
      TRADE_QUANT_LIVE_HEARTBEAT_MS: z.string().default(''),
      /** `on`: a tested strategy may trade by itself on practice money, on an account of its own. Blank: none starts, and nobody gets such an account. */
      TRADE_STRATEGY_RUNS: z.enum(['', 'on']).default(''),
      /** The login such a strategy trades with, which can't raise its limits (quant/live-run/ideas-login.ts). Blank: the service's own, and outside a test stack no strategy trades then. */
      TRADE_IDEAS_DATABASE_URL: z.union([z.literal(''), z.string().url()]).default(''),
      /** `on`: where the exchange takes no order from a wallet itself, somebody whose account is frozen confirms once and our service closes for them, for five minutes (venue/closing-key.ts). Blank: a freeze refuses every key. */
      TRADE_CLOSE_WHILE_FROZEN: z.enum(['', 'on']).default(''),
      /** Owner value: the largest order such a strategy may send, whatever its person allows. Blank refuses every start quant.signal_order_bound. */
      TRADE_STRATEGY_MAX_ORDER_NOTIONAL: z.string().default(''),
      /** Where our strategy lab answers. Blank: no run takes over a test, because nobody could say whether it stood real costs. */
      TRADE_LAB_URL: z.union([z.literal(''), z.string().url()]).default(''),
      /** Where svc-follow says what a copy of a trader should hold. Blank: nobody can be followed by a run, and none begins. */
      TRADE_FOLLOW_URL: z.union([z.literal(''), z.string().url()]).default(''),
      /** Where orders in a person's own wallet and payments between people are asked about when they stop everything. Blank: that service doesn't run beside this one. */
      TRADE_ONCHAIN_DESK_URL: z.union([z.literal(''), z.string().url()]).default(''),
      TRADE_PERSONAL_PAY_URL: z.union([z.literal(''), z.string().url()]).default(''),
      /** Where every payment out of a person's wallet is promised, also those signed for later. */
      TRADE_MONEY_URL: z.union([z.literal(''), z.string().url()]).default(''),
      IDENTITY_ADMISSION_SECRET: z.string().default(''),

      NOTIFY_URL: z.preprocess((v) => (v === '' ? undefined : v), z.string().url().optional()),

      /** Worst price a market BUY may be funded at, above the best ask.
       * NO DEFAULT trade.slippage_cap_unset */
      TRADE_MARKET_SLIPPAGE_CAP_BPS: z.string().default('').transform(parseOwnerIntegerEnv),

      /** The owner's spread limit for a spot market order on the user's venue, in basis points of the venue's best bid (J-cex-spot-03 #2): a market order is refused while the venue's best ask is further than this above its best bid.
       * NO DEFAULT trade.spread_limit_unset */
      TRADE_MARKET_SPREAD_LIMIT_BPS: z.string().default('').transform(parseOwnerIntegerEnv),
      /** How far a stop's fired market exit and a reduce-only close on the person's own venue account may cross the market, in bps from the price it is judged on (venue/close-slippage.ts): the one home of the close tolerance.
       * NO DEFAULT trade.close_slippage_unset */
      TRADE_CLOSE_SLIPPAGE_BPS: z.string().default('').transform(parseOwnerIntegerEnv),
      /** When this database was brought back from its backup; `host.mjs back` writes it. For 30 days after it an order is looked up at the exchange under its name before it goes out. */
      TRADE_CAME_BACK_AT: z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.coerce.date().optional()),
      /** The largest order the desk may send at once, without its review (instant placement), as a positive decimal in the market's quote asset (src/venue/user-venue-door.ts `assertInstantOrderCap`). A trader may set a lower one.
       * NO DEFAULT trade.instant_cap_unset */
      TRADE_INSTANT_ORDER_MAX_QUOTE: z.string().default(''),

      /** Cancel-all-after timeouts the owner publishes, in seconds, comma separated (for example "10,30,60").
       * NO DEFAULT trade.cancel_all_after_unset */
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

      TRADE_CONVERT_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(true)
        .transform((v) => (typeof v === 'boolean' ? v : !['0', 'false', 'off', 'no'].includes(v.toLowerCase()))),

      /** Convert on the person's own venue account (J-cex-spot-11 #4, src/venue/venue-convert.ts): how long a venue price may be accepted, in milliseconds, before a fresh one must be. The venue holds no price; this is only how long ours is fresh. NO DEFAULT: blank refuses every venue convert quote `trade.convert_window_unset`. */
      TRADE_CONVERT_ACCEPT_WINDOW_MS: z.string().default('').transform(parseOwnerIntegerEnv),

      TRADE_ALGO_JOBS_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      TRADE_ALGO_JOBS_INTERVAL_MS: z.coerce.number().int().min(250).max(1_000).default(1_000),

      TRADE_FUTURES_ENABLED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      TRADE_FUTURES_TEST_SEED: z
        .union([z.boolean(), z.string()])
        .default(false)
        .transform((v) => (typeof v === 'boolean' ? v : ['1', 'true', 'on', 'yes'].includes(v.toLowerCase()))),

      /** Where the desk's asset panel reads a coin's market cap, supply and description (`facts.coin`, market-facts/coin-facts.ts). Blank refuses every read by name (`trade.coin_facts_source_unset`); `coingecko` reads CoinGecko's public API, which takes no key and no sign-up. */
      TRADE_COIN_FACTS_SOURCE: z.enum(COIN_FACTS_SOURCES).default(''),

      /** Where the tax file reads what a dollar was worth in somebody's own currency on each day (`facts.dayRates`, market-facts/day-rates.ts). Blank refuses every read by name (`trade.day_rates_source_unset`); `ecb` reads the European Central Bank's public reference rates, which take no key and no sign-up. */
      TRADE_DAY_RATES_SOURCE: z.enum(DAY_RATES_SOURCES).default(''),

      /** Where the chart reads when rate decisions, inflation and jobs are published (`facts.bigDates`, market-facts/big-dates.ts). Blank refuses every read by name (`trade.big_dates_source_unset`); `publishers` reads the public calendars of those who publish them, without a key. */
      TRADE_BIG_DATES_SOURCE: z.enum(BIG_DATES_SOURCES).default(''),

      /** Quant live-deploy eligibility pin (R-quant / PX-S15).
       * NO DEFAULT */
      TRADE_QUANT_LIVE_DEPLOY_PIN: z.string().default(''),

      /** Fee tier snapshot check interval in ms (fee-tier-jobs.ts). NO DEFAULT: blank → the job is not scheduled, no snapshot runs and every tier stays where the last one left it. The snapshot time itself is the owner's, in the fee schedule's `tierProgram`. */
      TRADE_FEE_TIER_JOBS_INTERVAL_MS: z.string().default('').transform(parseOwnerIntegerEnv),

      /** The key VIP application proof files are encrypted with (spot/vip-applications.ts): 32 bytes as base64 or 64 hex characters. NO DEFAULT: blank or malformed → every application refuses `vip.proof_key_unset`; no key is improvised. */
      TRADE_VIP_PROOF_KEY: z.string().default(''),

      /** Spot maker/taker fee/rebate schedule (PTX-M21). JSON or empty.
       * NO DEFAULT */
      TRADE_FEE_SCHEDULE: z.string().default(''),
    }),
  );
export const env = loadEnv(tradeEnvSchema);
