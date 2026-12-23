import { startCustodyLayer } from '../local-test-state.mjs';
import path from 'node:path';
import { userVenueCount, userVenueKind, userVenueSwitchOn } from '../local-test-venue.mjs';
import { loadProfile } from '../owner-settings.mjs';
import { testOptionQuotes, testUnderlyingMarks } from '../seed-options-test-listing.mjs';
import { dayLinesPace, venueListings } from '../local-test-listings.mjs';

function liveOutsideSource(name) {
  return process.env.LOCAL_STACK_DESK_OUTSIDE_SOURCES === 'on' ? name : '';
}

function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/trade.json.`);
  return entry.value;
}

function leadBalance(raw, testDefault) {
  if (raw === 'blank') return '';
  if (raw && /^\d+(\.\d+)?$/.test(raw)) return raw;
  return testDefault;
}

function developerHosts() {
  const hosts = JSON.parse(testValue('TRADE_DEVELOPER_HOSTS'));
  if (process.env.LOCAL_STACK_TRADE_DEVELOPER_HOSTS === 'regional') {
    for (const protocol of Object.keys(hosts)) hosts[protocol].regional = `regional.${hosts[protocol].production}`;
  }
  return JSON.stringify(hosts);
}

function otcDeskLaw() {
  const law = JSON.parse(testValue('TRADE_OTC_DESK_LAW'));
  if (process.env.LOCAL_STACK_TRADE_OTC_SETTLE_WINDOW === 'off') delete law.settleWindowMs;
  if (process.env.LOCAL_STACK_TRADE_OTC_MIN_NOTIONAL === 'off') delete law.minNotional;
  if (process.env.LOCAL_STACK_TRADE_OTC_ASSETS === 'off') delete law.assets;
  if (process.env.LOCAL_STACK_TRADE_OTC_MIN_TIER === 'off') delete law.minTier;
  return JSON.stringify(law);
}

function otcConvertBounds() {
  return process.env.LOCAL_STACK_TRADE_OTC_CONVERT_BOUNDS === 'off' ? '' : testValue('TRADE_OTC_CONVERT_BOUNDS');
}

function otcMakerDirectory() {
  if (process.env.LOCAL_STACK_TRADE_OTC_MAKERS === 'off') return '';
  const directory = JSON.parse(testValue('TRADE_OTC_MAKER_DIRECTORY'));
  if (process.env.LOCAL_STACK_TRADE_OTC_SPREADS === 'off') for (const maker of directory.makers) delete maker.spreadBps;
  return JSON.stringify(directory);
}

export default ({ c, secrets, dbUrl, urlOf, PORTS, P, TEST_FUTURES_LADDER_POLICY }) => ({
  name: 'trade',
  env: () => ({
    ...c('svc-trade', PORTS.trade),
    DATABASE_URL: dbUrl('svc_trade', secrets),
    LEDGER_URL: urlOf('ledger'),
    TRADE_OPTIONS_TEST_QUOTES: testOptionQuotes(),
    TRADE_PAPER_OPTIONS_START_BALANCE: testValue('TRADE_PAPER_OPTIONS_START_BALANCE'),
    TRADE_PAPER_OPTIONS_TEST_UNDERLYING_MARKS: testUnderlyingMarks(),
    TRADE_COIN_FACTS_SOURCE: liveOutsideSource('coingecko'),
    TRADE_HEADLINES_SOURCE: liveOutsideSource('rss'),
    TRADE_OPTIONS_QUOTE_SOURCE: liveOutsideSource('deribit'),
    IDENTITY_URL: urlOf('identity'),
    ...(process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'turnkey' ||
    ['hl-testnet', 'practice'].includes(userVenueKind(process.env.LOCAL_STACK_USER_VENUE))
      ? { PROTOCOL_URL: urlOf('protocol') }
      : {}),
    PROTOCOL_PQ_ACCOUNT_URL: urlOf('protocol'),
    BANK_URL: urlOf('bank'),
    AGENTS_URL: urlOf('agents'),
    CAMPAIGNS_URL: urlOf('campaigns'),
    QUANT_URL: urlOf('quant'),
    MATCHING_URL: urlOf('matching'),
    LEDGER_CUSTODY_LAYER: startCustodyLayer(),
    NOTIFY_URL: urlOf('notify'),
    TOKEN_URL: urlOf('token'),
    IDENTITY_ADMISSION_SECRET: secrets.tradeAdmission,
    // LOCAL TEST owner risk limits, not owner decisions: the stack stands in for the owner
    // under Nitro's 2026-10-13 option B. pretrade-credit.ts only requires them to be published
    // integers; it does not compare orders against them. Test funds only.
    // LOCAL TEST tape history (local-test-market.mjs history): svc-trade's signed route that moves TEST tape fills
    // into the past. svc-trade refuses to start with it outside APP_ENV dev/test (spot/local-test-tape.ts).
    TRADE_LOCAL_TEST_TAPE_RETIME: 'on',
    TEST_AGE_DOOR: 'on',
    TRADE_MAX_ORDER: '100000',
    TRADE_MAX_POSITION: '5000000',
    TRADE_MAX_LOSS: '100000',
    // LOCAL TEST, not an owner decision (option B, 2026-10-13): realistic retail-exchange commercial values.
    // Market buys are funded at bestAsk x (1 + cap) and refuse trade.slippage_cap_unset without it
    // (services/svc-trade/src/env.ts TRADE_MARKET_SLIPPAGE_CAP_BPS): 50 bps. `LOCAL_STACK_TRADE_SLIPPAGE_CAP=off` on a restart
    // leaves it blank, so J-derivatives-02 #5 sees a market open refused by name (trade.slippage_cap_unset).
    TRADE_MARKET_SLIPPAGE_CAP_BPS: process.env.LOCAL_STACK_TRADE_SLIPPAGE_CAP === 'off' ? '' : '50',
    // LOCAL TEST, not an owner decision: the spread limit a venue spot market order is refused past (services/svc-trade/src/
    // env.ts TRADE_MARKET_SPREAD_LIMIT_BPS): 100 bps, wide of the TEST venue's ladder. `LOCAL_STACK_TRADE_SPREAD_LIMIT=off`
    // on a restart leaves it blank, so J-cex-spot-03 #2 sees a market order refused "protection not set".
    TRADE_MARKET_SPREAD_LIMIT_BPS: process.env.LOCAL_STACK_TRADE_SPREAD_LIMIT === 'off' ? '' : '100',
    // LOCAL TEST, not an owner decision: the largest order the desk sends without its review (services/svc-trade/src/env.ts
    // TRADE_INSTANT_ORDER_MAX_QUOTE), 10,000 in the quote asset, above the desk's instant journeys' orders.
    TRADE_INSTANT_ORDER_MAX_QUOTE: '10000',
    // LOCAL TEST: the close tolerance a stop's market exit and a reduce-only close cross by (services/svc-trade/src/env.ts
    // TRADE_CLOSE_SLIPPAGE_BPS): 1000 bps, 10%. `LOCAL_STACK_TRADE_CLOSE_SLIPPAGE=off` on a restart leaves it blank, so every
    // such close is refused by name (trade.close_slippage_unset).
    TRADE_CLOSE_SLIPPAGE_BPS: process.env.LOCAL_STACK_TRADE_CLOSE_SLIPPAGE === 'off' ? '' : '1000',
    TRADE_CONVERT_ENABLED: process.env.LOCAL_STACK_TRADE_CONVERT === 'off' ? 'false' : 'true',
    TRADE_CONVERT_SPREAD_BPS: '20',
    // LOCAL TEST, not owner decisions: the operator reconcile sweep (J-cex-spot-18 #3) is switched on here, with a size and
    // an age floor. Off or blank, the sweep refuses (reconcile_sweep_disabled, reconcile_sweep_unconfigured). 15 s is the
    // stack's own guess at how long a fill takes to reach trade.fills; a hold is released only on a second sighting of
    // its order's engine miss at least that long after the first.
    TRADE_OPERATOR_SWEEP_ENABLED: 'true',
    TRADE_OPERATOR_SWEEP_LIMIT: '500',
    TRADE_OPERATOR_SWEEP_MIN_AGE_SECONDS: '15',
    // LOCAL TEST, not an owner decision: how often the limit-convert sweep prices each waiting limit convert. Without it
    // no sweep runs and placing one refuses trade.convert_limit_unset; every 2 s so J-cex-spot-11 #8 sees its fill soon.
    TRADE_CONVERT_LIMIT_SWEEP_INTERVAL_MS: '2000',
    // LOCAL TEST, not an owner decision: how often the seed job looks at the operator-written seeding configuration
    // (J-cex-spot-20 #5). Seeding itself stays off: TRADE_MM_SEED_ENABLED is unset and no market has an approved row
    // until a journey writes one. Every 5 s (the env's floor) so J-cex-spot-20 #4 sees the seed soon.
    TRADE_MM_SEED_INTERVAL_MS: '5000',
    TRADE_MM_SEED_STATE_PATH: path.join(P.data, 'mm-seed-last-run.json'),
    TRADE_CONVERT_QUOTE_TTL_MS: '15000',
    TRADE_CONVERT_ACCEPT_WINDOW_MS: testValue('TRADE_CONVERT_ACCEPT_WINDOW_MS'),
    // LOCAL TEST, not an owner decision (option B, 2026-10-13): the dead-man switch (cancel-all-after) timeouts, in
    // seconds, as retail exchanges publish them (OKX accepts 10 to 120). Without them arming refuses
    // trade.cancel_all_after_unset. The sweep runs every second here so a journey does not wait on the 5 s default.
    TRADE_CANCEL_ALL_AFTER_TIMEOUTS_SEC: '10,30,60,120',
    TRADE_MARGIN_USE_WARN_LEVELS: testValue('TRADE_MARGIN_USE_WARN_LEVELS'),
    TRADE_CANCEL_ALL_AFTER_SWEEP_INTERVAL_MS: '1000',
    // LOCAL TEST, not an owner decision: how often the fee tier snapshot job looks for a due snapshot. It runs a
    // snapshot only when the schedule in force has a tier programme with a snapshot time (spot/fee-tier-jobs.ts), so
    // with the boot schedule below it does nothing; J-cex-spot-10 #5-#6 publishes a TEST programme. Blank is off.
    TRADE_FEE_TIER_JOBS_INTERVAL_MS: '5000',
    // LOCAL TEST, not an owner decision (RC-cex-spot-05; J-cex-spot-15 #10): book snapshot capture interval and
    // historical dataset materializer tick. `LOCAL_STACK_TRADE_HISTORY_BOOK_INTERVAL=off` leaves the owner book
    // interval blank so book datasets refuse `trade.history_book_interval_unset`.
    TRADE_HISTORY_BOOK_INTERVAL_MS:
      process.env.LOCAL_STACK_TRADE_HISTORY_BOOK_INTERVAL === 'off' ? '' : testValue('TRADE_HISTORY_BOOK_INTERVAL_MS'),
    TRADE_HISTORY_JOBS_INTERVAL_MS: '2000',
    TRADE_VIP_PROOF_KEY: secrets.tradeVipProofKey,
    TRADE_AGENT_KEY_SEED: secrets.tradeAgentKeySeed,
    // LOCAL TEST, not an owner decision (option B, 2026-10-13). Fee schedule reference: OKX's public
    // regular-user spot tier, maker 8 bps, taker 10 bps, no maker rebate (makerRebateBps omitted).
    // Without it trade refuses every order with 400 trade.fee_schedule_blank
    // (services/svc-trade/src/spot/fee-schedule.ts, trade-service.ts assertOwnerFeeSchedulePublished).
    // The perpetual block is LOCAL TEST too: the regular-tier perpetual rates OKX is widely reported to publish,
    // maker 2 bps and taker 5 bps (not checked against its own page). Futures orders keep these rates; without the
    // block they refuse trade.fee_product_unpublished (svc-trade futures/matched-order-plan.ts perpetualFeeRates).
    TRADE_FEE_SCHEDULE: JSON.stringify({
      published: true,
      version: 'local-test:okx-regular-spot-reference',
      makerBps: '8',
      takerBps: '10',
      perpetual: { makerBps: '2', takerBps: '5' },
    }),
    // LOCAL TEST futures, not owner decisions (option B, 2026-10-13), for the derivatives journeys. The one listing is
    // the labelled TEST perpetual `local-test-gates.mjs futures` lists (`test = true`, shown only with TRADE_FUTURES_TEST_SEED).
    // Opens refuse trade.futures_unconfigured without a profit source, and liquidation prices stay unknown without
    // the ladder. The ladder is the coarse mechanism-test table (ladder-policy.test-harness.ts), not a risk opinion.
    TRADE_FUTURES_ENABLED: 'true',
    TRADE_FUTURES_TEST_SEED: process.env.LOCAL_STACK_TEST_MARKETS === 'off' ? 'false' : 'true',
    TRADE_FUTURES_JOBS_ENABLED: 'true',
    TRADE_FUTURES_PROFIT_SOURCE: 'house:futures-loss:available',
    TRADE_FUTURES_LADDER_POLICY: process.env.LOCAL_STACK_TRADE_FUTURES_LADDER === 'off' ? '' : JSON.stringify(TEST_FUTURES_LADDER_POLICY),
    // LOCAL TEST liquidation mark limits, not an owner publication (MKT-0057): the code's own compiled 300 s / 60 s /
    // 2000 bps, set here so the TEST perpetual's liquidation runs on the stack (J-derivatives-04 #2). Blank, as in
    // production until the owner publishes them, the tick refuses every liquidation with trade.mark_unusable.
    TRADE_FUTURES_LIQUIDATION_LIMITS: JSON.stringify({ maxAgeSeconds: 300, liquidationMaxAgeSeconds: 60, maxDeviationBps: 2000 }),
    TRADE_FUTURES_MAX_LEVERAGE: '10',
    TRADE_FUTURES_MATCHING_ENABLED: 'true',
    TRADE_FUTURES_PRICE_BAND: '0.05',
    TRADE_FUTURES_CONDITIONAL_JOBS_ENABLED: 'true',
    TRADE_FUTURES_CONDITIONAL_JOBS_INTERVAL_MS: '2000',
    // LOCAL TEST collateral haircut, not an owner decision: 0 bps on cash in the settle asset, as large venues are widely
    // reported to count USDT margin in full. Without it every futures open refuses trade.haircut_unset.
    TRADE_COLLATERAL_HAIRCUT_BPS: '0',
    TRADE_FUTURES_INDEX_SPOT_MARKETS: 'BTC/USDT:USDT=BTC/USDT',
    // LOCAL TEST, not owner decisions: copy trading's leader fee share, country list, risk disclosure and lead-page
    // metric definitions, read from the labelled TEST profile so the copy journeys run on TEST money. Each one
    // blank refuses by name (services/svc-trade/src/env.ts); production stays blank until the owner sets it.
    TRADE_COPY_FEE_SHARE_LAW: testValue('TRADE_COPY_FEE_SHARE_LAW'),
    // LOCAL TEST, not owner decisions: the charts module's fallback feed source list and its audit export row limit
    // (J-charts-desk-19 #3 #4). `LOCAL_STACK_TRADE_CHART_FALLBACK=blank` on a restart leaves the list blank, so a switch
    // to a fallback refuses trade.chart_feed.fallback_sources_unset. Production stays blank until the owner sets both.
    TRADE_CHART_FEED_FALLBACK_SOURCES:
      process.env.LOCAL_STACK_TRADE_CHART_FALLBACK === 'blank' ? '' : testValue('TRADE_CHART_FEED_FALLBACK_SOURCES'),
    TRADE_CHART_CONTROL_EXPORT_ROW_LIMIT: testValue('TRADE_CHART_CONTROL_EXPORT_ROW_LIMIT'),
    TRADE_COPY_JURISDICTION_LAW:
      process.env.LOCAL_STACK_TRADE_COPY_JURISDICTION === 'blank' ? '' : testValue('TRADE_COPY_JURISDICTION_LAW'),
    TRADE_COPY_METRIC_DEFINITIONS: testValue('TRADE_COPY_METRIC_DEFINITIONS'),
    TRADE_COPY_MIN_TIER: testValue('TRADE_COPY_MIN_TIER'),
    TRADE_COPY_LEAD_REAPPLY_WAIT_SECONDS: testValue('TRADE_COPY_LEAD_REAPPLY_WAIT_SECONDS'),
    TRADE_COPY_LEAD_MIN_VENUE_USDC: leadBalance(
      process.env.LOCAL_STACK_TRADE_COPY_LEAD_BALANCE,
      testValue('TRADE_COPY_LEAD_MIN_VENUE_USDC'),
    ),
    TRADE_COPY_LEAD_MISSION_MIN_USDC: testValue('TRADE_COPY_LEAD_MISSION_MIN_USDC'),
    TRADE_COPY_LEAD_DAILY_BUY_CAP: testValue('TRADE_COPY_LEAD_DAILY_BUY_CAP'),
    TRADE_COPY_LEAD_PAIR_HOLDING_LIMITS: testValue('TRADE_COPY_LEAD_PAIR_HOLDING_LIMITS'),
    TRADE_COPY_MIN_INVESTMENT: process.env.LOCAL_STACK_TRADE_COPY_MIN_INVESTMENT === 'off' ? '' : testValue('TRADE_COPY_MIN_INVESTMENT'),
    TRADE_COPY_DAY_START_UTC_OFFSET_MINUTES:
      process.env.LOCAL_STACK_TRADE_COPY_DAY_START_UTC_OFFSET_MINUTES ?? testValue('TRADE_COPY_DAY_START_UTC_OFFSET_MINUTES'),
    TRADE_SIGNAL_MAX_ALERT_AGE_SECONDS: testValue('TRADE_SIGNAL_MAX_ALERT_AGE_SECONDS'),
    TRADE_SIGNAL_WEBHOOK_DAYS: testValue('TRADE_SIGNAL_WEBHOOK_DAYS'),
    // LOCAL TEST, not an owner decision: the lowest tier that may create a bot. Blank refuses every bot
    // (trade.bots_verification_level_not_set, algo/bots-verification.ts), which a unit test keeps proving.
    // `LOCAL_STACK_TRADE_BOTS_LEVEL=blank` on a restart leaves it blank, so J-copy-bots-otc-14 #2 sees every bot refused.
    TRADE_BOTS_VERIFICATION_LEVEL: process.env.LOCAL_STACK_TRADE_BOTS_LEVEL === 'blank' ? '' : testValue('TRADE_BOTS_VERIFICATION_LEVEL'),
    // LOCAL TEST, not owner decisions: the grid counts a spot grid bot may use. Either blank refuses every grid create
    // (trade.grid_count_range_not_set, grid/policy.ts); production stays blank until the owner sets them.
    TRADE_GRID_COUNT_MIN: testValue('TRADE_GRID_COUNT_MIN'),
    TRADE_GRID_COUNT_MAX: testValue('TRADE_GRID_COUNT_MAX'),
    // LOCAL TEST, not an owner decision: how far a grid bound may sit from the market price. Blank refuses every grid
    // create (trade.bots_grid_bounds_band_not_set, grid/policy.ts); production stays blank until the owner sets it.
    // `LOCAL_STACK_TRADE_GRID_BAND=blank` on a restart leaves it blank, so J-copy-bots-otc-14 #4 sees that refusal.
    TRADE_GRID_BOUNDS_MAX_DISTANCE_BPS:
      process.env.LOCAL_STACK_TRADE_GRID_BAND === 'blank' ? '' : testValue('TRADE_GRID_BOUNDS_MAX_DISTANCE_BPS'),
    // LOCAL TEST, not an owner decision: the daily cap on grid bot profit withdrawals (owner setting
    // trade.bots_withdraw_daily_cap). Blank refuses every withdrawal (trade.bots_withdraw_cap_unset, grid/policy.ts);
    // production stays blank until the owner sets it. `LOCAL_STACK_TRADE_BOTS_WITHDRAW_CAP=blank` on a restart leaves it
    // blank, so J-copy-bots-otc-14 #7 sees that refusal.
    TRADE_BOTS_WITHDRAW_DAILY_CAP:
      process.env.LOCAL_STACK_TRADE_BOTS_WITHDRAW_CAP === 'blank' ? '' : testValue('TRADE_BOTS_WITHDRAW_DAILY_CAP'),
    // LOCAL TEST, not an owner decision: the cap on what one recurring buy may invest in all once topped up by API (owner
    // setting trade.recurring_topup_cap). Blank refuses every top-up (trade.recurring_topup_cap_unset, recurring/policy.ts);
    // production stays blank until the owner sets it.
    TRADE_RECURRING_TOPUP_CAP: testValue('TRADE_RECURRING_TOPUP_CAP'),
    // LOCAL TEST, not an owner decision: the window the operator module counts quotes in. Blank refuses the metrics read
    // (trade.ops_metrics_window_not_set, admin/copy-bots-otc.ts), which a unit test keeps proving.
    // `LOCAL_STACK_TRADE_OPS_METRICS_WINDOW=off` on a start or restart leaves it blank, so J-copy-bots-otc-13 #1 sees
    // that refusal on the screen.
    ...(process.env.LOCAL_STACK_TRADE_OPS_METRICS_WINDOW === 'off'
      ? {}
      : { TRADE_OPS_METRICS_WINDOW_SECONDS: testValue('TRADE_OPS_METRICS_WINDOW_SECONDS') }),
    // LOCAL TEST, not an owner decision: the copy driver places each copy as the follower, so J-copy-bots-otc-01 #8
    // sees a first copied trade on TEST money. Production leaves it off until the owner turns copy placing on.
    TRADE_COPY_PLACE_MIRROR: 'on',
    // LOCAL TEST, not an owner decision: the TWAP slice scheduler runs, so a bot made on the stack is a live schedule on
    // TEST money. With it off every create refuses trade.algo_jobs_disabled (algo/jobs-gate.ts), which unit tests keep
    // proving. Production leaves it off until an operator turns it on.
    // LOCAL_STACK_TRADE_ALGO_JOBS=off restarts trade with it off, so J-copy-bots-otc-23 #2 sees the scheduler-off refusal.
    TRADE_ALGO_JOBS_ENABLED: process.env.LOCAL_STACK_TRADE_ALGO_JOBS === 'off' ? 'off' : 'on',
    // LOCAL TEST only: `LOCAL_STACK_TEST_REGION_SERVED=off` on a restart adds a TEST business block for the TEST region AA
    // (packages/config jurisdiction.ts testBusinessBlocksFromEnv), and edge.mjs then stamps every request from AA, so the
    // venue door's region gate blocks this account, named on the gated list (J-derivatives-01 #2), as bank.mjs does.
    ...(process.env.LOCAL_STACK_TEST_REGION_SERVED === 'off' ? { INTAFACED_TEST_BUSINESS_BLOCKS: 'TEST:AA' } : {}),
    // LOCAL TEST, not owner decisions: the quote desk's law and its reference price, read from the labelled TEST profile
    // so the OTC journeys price, accept and settle on TEST money against the house inventory.
    // Each one blank refuses by name (services/svc-trade/src/otc/); production stays blank until the owner sets it.
    // `LOCAL_STACK_TRADE_OTC_SETTLE_WINDOW=off` on a start or restart leaves the law's settle window blank (no deferral),
    // so its "Not set" state can be seen too (J-copy-bots-otc-24 #7). `LOCAL_STACK_TRADE_OTC_MIN_NOTIONAL=off` leaves the
    // desk minimum blank, so a request refuses `trade.rfq_size_not_set` (J-copy-bots-otc-24 #4).
    // `LOCAL_STACK_TRADE_OTC_MAKERS=off` leaves the provider list blank, so a request refuses "No providers set" (#2).
    // `LOCAL_STACK_TRADE_OTC_SPREADS=off` leaves every outside provider's spread blank, so asking one refuses
    // `trade.otc_provider_spread_unset` (#5).
    // `LOCAL_STACK_TRADE_OTC_ASSETS=off` leaves the desk's asset list blank, so the overview reads "Not set" and a request
    // refuses `trade.otc_assets_unset` (#1). `LOCAL_STACK_TRADE_OTC_MIN_TIER=off` leaves the desk's verification level
    // blank, so every request refuses `trade.otc_level_unset` (#3). `LOCAL_STACK_TRADE_OTC_CONVERT_BOUNDS=off` leaves the
    // size range for a conversion at the desk price blank, so Convert reads "Not set" and refuses
    // `trade.convert_bounds_not_set` (#9).
    TRADE_OTC_DESK_LAW: otcDeskLaw(),
    TRADE_OTC_MAKER_DIRECTORY: otcMakerDirectory(),
    TRADE_OTC_CONVERT_BOUNDS: otcConvertBounds(),
    TRADE_OTC_MIDS: testValue('TRADE_OTC_MIDS'),
    // LOCAL TEST ONLY, not an owner decision: the developer portal's hosts, regional host rule and data terms
    // (J-developer-01 #2, #3, #6). `LOCAL_STACK_TRADE_DEVELOPER_HOSTS=off`, `LOCAL_STACK_TRADE_DEVELOPER_REGIONAL_RULE=off`
    // or `LOCAL_STACK_TRADE_DEVELOPER_DATA_TERMS=off` on a start or restart leaves that setting blank, so its refusal can be
    // seen too; `LOCAL_STACK_TRADE_DEVELOPER_HOSTS=regional` adds TEST regional hosts (developerHosts).
    // The same switch blanks the stream endpoint hosts (J-developer-09 #1), so the WebSocket page reads "host not set" too.
    ...(process.env.LOCAL_STACK_TRADE_DEVELOPER_HOSTS === 'off'
      ? {}
      : { TRADE_DEVELOPER_HOSTS: developerHosts(), TRADE_DEVELOPER_STREAM_HOSTS: testValue('TRADE_DEVELOPER_STREAM_HOSTS') }),
    ...(process.env.LOCAL_STACK_TRADE_DEVELOPER_REGIONAL_RULE === 'off'
      ? {}
      : { TRADE_DEVELOPER_REGIONAL_RULE: testValue('TRADE_DEVELOPER_REGIONAL_RULE') }),
    ...(process.env.LOCAL_STACK_TRADE_DEVELOPER_DATA_TERMS === 'off'
      ? {}
      : { TRADE_DEVELOPER_DATA_TERMS: testValue('TRADE_DEVELOPER_DATA_TERMS') }),
    // LOCAL TEST ONLY: no bot policy is published by default (the owner has published none). A start or restart with
    // `LOCAL_STACK_TRADE_DEVELOPER_BOT_POLICY=on` publishes the profile's TEST policy, so J-cex-spot-15 #3 sees the page
    // once a policy is published too.
    ...(process.env.LOCAL_STACK_TRADE_DEVELOPER_BOT_POLICY === 'on'
      ? { TRADE_DEVELOPER_BOT_POLICY: testValue('TRADE_DEVELOPER_BOT_POLICY') }
      : {}),
    ...(userVenueSwitchOn(process.env.LOCAL_STACK_USER_VENUE)
      ? {
          TRADE_USER_VENUE_URL: urlOf('test-venue'),
          ...(userVenueCount(process.env.LOCAL_STACK_USER_VENUE) === 2 ? { TRADE_USER_VENUE_URLS: urlOf('test-venue-b') } : {}),
          TRADE_USER_VENUE_TEST_LISTINGS: venueListings(process.env).join(','),
          ...dayLinesPace(process.env),
          TRADE_USER_VENUE_ELIGIBILITY_LEVEL:
            process.env.LOCAL_STACK_USER_VENUE_ELIGIBILITY === 'off' ? '' : testValue('TRADE_USER_VENUE_ELIGIBILITY_LEVEL'),
          TRADE_USER_VENUE_BUILDER_ADDRESS: testValue('TRADE_USER_VENUE_BUILDER_ADDRESS'),
          TRADE_USER_VENUE_BUILDER_FEE_BPS:
            process.env.LOCAL_STACK_USER_VENUE_BUILDER_FEE === 'off' ? '' : testValue('TRADE_USER_VENUE_BUILDER_FEE_BPS'),
          TRADE_AGENT_ACCOUNT_CEILING:
            process.env.LOCAL_STACK_AGENT_ACCOUNT_CEILING === 'off' ? '' : testValue('TRADE_AGENT_ACCOUNT_CEILING'),
          TRADE_AGENT_ACCOUNT_ASSET: testValue('TRADE_AGENT_ACCOUNT_ASSET'),
          TRADE_PROTECTION_ENGINE_INTERVAL_MS: '1000',
          ...(userVenueKind(process.env.LOCAL_STACK_USER_VENUE) === 'hl-testnet'
            ? { TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS: '15000', TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE: '24' }
            : {}),
          TRADE_AGENT_MAX_ORDER_NOTIONAL: testValue('TRADE_AGENT_MAX_ORDER_NOTIONAL'),
          TRADE_AGENT_WORST_PRICE_BPS: testValue('TRADE_AGENT_WORST_PRICE_BPS'),
          TRADE_AGENT_MARKETS: [testValue('TRADE_AGENT_MARKETS'), process.env.LOCAL_STACK_AGENT_MARKETS_ADD?.trim()]
            .filter(Boolean)
            .join(','),
          TRADE_AGENT_MAX_LEVERAGE: testValue('TRADE_AGENT_MAX_LEVERAGE'),
          TRADE_AGENT_MAX_DAILY_LOSS: testValue('TRADE_AGENT_MAX_DAILY_LOSS'),
          TRADE_QUANT_LIVE: 'on',
          TRADE_QUANT_LIVE_HEARTBEAT_MS: testValue('TRADE_QUANT_LIVE_HEARTBEAT_MS'),
          TRADE_USER_VENUE_ORDERS_PAGE_MAX:
            process.env.LOCAL_STACK_USER_VENUE_ORDERS_PAGE_MAX === 'off' ? '' : testValue('TRADE_USER_VENUE_ORDERS_PAGE_MAX'),
          // A fee paid in practice money is never INTAFACED's money, so none of it reaches the ledger.
          TRADE_BUILDER_FEE_POSTER:
            process.env.LOCAL_STACK_BUILDER_FEE_POSTER === 'off' || userVenueKind(process.env.LOCAL_STACK_USER_VENUE) === 'practice'
              ? 'off'
              : 'on',
          TRADE_BUILDER_FEE_POSTER_INTERVAL_MS: userVenueKind(process.env.LOCAL_STACK_USER_VENUE) === 'hl-testnet' ? '30000' : '2000',
          ...(userVenueKind(process.env.LOCAL_STACK_USER_VENUE) === 'hl-testnet'
            ? {
                TRADE_BUILDER_FEE_POSTER_ACCOUNTS_PER_MINUTE: '3',
                TRADE_BUILDER_FEE_RECON_ACCOUNTS_PER_MINUTE: '2',
                TRADE_BUILDER_FEE_RECON_INTERVAL_MS: '3600000',
              }
            : {}),
          TRADE_BUILDER_FEE_COLLECT_INTERVAL_MS: '2000',
          TRADE_BUILDER_MODE_CHECK_INTERVAL_MS: '2000',
          TRADE_BUILDER_MODE_ALERT_CONTACT: testValue('TRADE_BUILDER_MODE_ALERT_CONTACT'),
          TRADE_OWN_FUNDS_FLOAT: testValue('TRADE_OWN_FUNDS_FLOAT'),
          TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS: testValue('TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS'),
          TRADE_OWN_FUNDS_WALLET: testValue('TRADE_OWN_FUNDS_WALLET'),
          TRADE_BUILDER_KEY_SEED: testValue('TRADE_BUILDER_KEY_SEED'),
          ...(['hl-testnet', 'hl-recorded'].includes(userVenueKind(process.env.LOCAL_STACK_USER_VENUE))
            ? {
                TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS: '60000',
                TRADE_BUILDER_MODE_CHECK_INTERVAL_MS: '60000',
                TRADE_BUILDER_FEE_COLLECT_INTERVAL_MS: '60000',
                TRADE_HISTORY_JOBS_INTERVAL_MS: '60000',
                ...(process.env.LOCAL_STACK_TRADE_HISTORY_BOOK_INTERVAL === 'off' ? {} : { TRADE_HISTORY_BOOK_INTERVAL_MS: '60000' }),
              }
            : {}),
        }
      : {}),
  }),
});
