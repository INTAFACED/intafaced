import { startCustodyLayer } from '../local-test-state.mjs';
import path from 'node:path';
import { testVenuePerpetuals, userVenueCount, userVenueKind, userVenueSwitchOn } from '../local-test-venue.mjs';
import { loadProfile } from '../owner-settings.mjs';
import { testOptionQuotes, testUnderlyingMarks } from '../seed-options-test-listing.mjs';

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
    ...(process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'turnkey' || userVenueKind(process.env.LOCAL_STACK_USER_VENUE) === 'hl-testnet'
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
    TRADE_LOCAL_TEST_TAPE_RETIME: 'on',
    TEST_AGE_DOOR: 'on',
    TRADE_MAX_ORDER: '100000',
    TRADE_MAX_POSITION: '5000000',
    TRADE_MAX_LOSS: '100000',
    TRADE_MARKET_SLIPPAGE_CAP_BPS: process.env.LOCAL_STACK_TRADE_SLIPPAGE_CAP === 'off' ? '' : '50',
    TRADE_MARKET_SPREAD_LIMIT_BPS: process.env.LOCAL_STACK_TRADE_SPREAD_LIMIT === 'off' ? '' : '100',
    TRADE_INSTANT_ORDER_MAX_QUOTE: '10000',
    TRADE_CLOSE_SLIPPAGE_BPS: process.env.LOCAL_STACK_TRADE_CLOSE_SLIPPAGE === 'off' ? '' : '1000',
    TRADE_CONVERT_ENABLED: process.env.LOCAL_STACK_TRADE_CONVERT === 'off' ? 'false' : 'true',
    TRADE_CONVERT_SPREAD_BPS: '20',
    TRADE_OPERATOR_SWEEP_ENABLED: 'true',
    TRADE_OPERATOR_SWEEP_LIMIT: '500',
    TRADE_OPERATOR_SWEEP_MIN_AGE_SECONDS: '15',
    TRADE_CONVERT_LIMIT_SWEEP_INTERVAL_MS: '2000',
    TRADE_MM_SEED_INTERVAL_MS: '5000',
    TRADE_MM_SEED_STATE_PATH: path.join(P.data, 'mm-seed-last-run.json'),
    TRADE_CONVERT_QUOTE_TTL_MS: '15000',
    TRADE_CONVERT_ACCEPT_WINDOW_MS: testValue('TRADE_CONVERT_ACCEPT_WINDOW_MS'),
    TRADE_CANCEL_ALL_AFTER_TIMEOUTS_SEC: '10,30,60,120',
    TRADE_MARGIN_USE_WARN_LEVELS: testValue('TRADE_MARGIN_USE_WARN_LEVELS'),
    TRADE_CANCEL_ALL_AFTER_SWEEP_INTERVAL_MS: '1000',
    TRADE_FEE_TIER_JOBS_INTERVAL_MS: '5000',
    TRADE_HISTORY_BOOK_INTERVAL_MS:
      process.env.LOCAL_STACK_TRADE_HISTORY_BOOK_INTERVAL === 'off' ? '' : testValue('TRADE_HISTORY_BOOK_INTERVAL_MS'),
    TRADE_HISTORY_JOBS_INTERVAL_MS: '2000',
    TRADE_VIP_PROOF_KEY: secrets.tradeVipProofKey,
    TRADE_AGENT_KEY_SEED: secrets.tradeAgentKeySeed,
    TRADE_FEE_SCHEDULE: JSON.stringify({
      published: true,
      version: 'local-test:okx-regular-spot-reference',
      makerBps: '8',
      takerBps: '10',
      perpetual: { makerBps: '2', takerBps: '5' },
    }),
    TRADE_FUTURES_ENABLED: 'true',
    TRADE_FUTURES_TEST_SEED: process.env.LOCAL_STACK_TEST_MARKETS === 'off' ? 'false' : 'true',
    TRADE_FUTURES_JOBS_ENABLED: 'true',
    TRADE_FUTURES_PROFIT_SOURCE: 'house:futures-loss:available',
    TRADE_FUTURES_LADDER_POLICY: process.env.LOCAL_STACK_TRADE_FUTURES_LADDER === 'off' ? '' : JSON.stringify(TEST_FUTURES_LADDER_POLICY),
    TRADE_FUTURES_LIQUIDATION_LIMITS: JSON.stringify({ maxAgeSeconds: 300, liquidationMaxAgeSeconds: 60, maxDeviationBps: 2000 }),
    TRADE_FUTURES_MAX_LEVERAGE: '10',
    TRADE_FUTURES_MATCHING_ENABLED: 'true',
    TRADE_FUTURES_PRICE_BAND: '0.05',
    TRADE_FUTURES_CONDITIONAL_JOBS_ENABLED: 'true',
    TRADE_FUTURES_CONDITIONAL_JOBS_INTERVAL_MS: '2000',
    TRADE_COLLATERAL_HAIRCUT_BPS: '0',
    TRADE_FUTURES_INDEX_SPOT_MARKETS: 'BTC/USDT:USDT=BTC/USDT',
    TRADE_COPY_FEE_SHARE_LAW: testValue('TRADE_COPY_FEE_SHARE_LAW'),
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
    TRADE_BOTS_VERIFICATION_LEVEL: process.env.LOCAL_STACK_TRADE_BOTS_LEVEL === 'blank' ? '' : testValue('TRADE_BOTS_VERIFICATION_LEVEL'),
    TRADE_GRID_COUNT_MIN: testValue('TRADE_GRID_COUNT_MIN'),
    TRADE_GRID_COUNT_MAX: testValue('TRADE_GRID_COUNT_MAX'),
    TRADE_GRID_BOUNDS_MAX_DISTANCE_BPS:
      process.env.LOCAL_STACK_TRADE_GRID_BAND === 'blank' ? '' : testValue('TRADE_GRID_BOUNDS_MAX_DISTANCE_BPS'),
    TRADE_BOTS_WITHDRAW_DAILY_CAP:
      process.env.LOCAL_STACK_TRADE_BOTS_WITHDRAW_CAP === 'blank' ? '' : testValue('TRADE_BOTS_WITHDRAW_DAILY_CAP'),
    TRADE_RECURRING_TOPUP_CAP: testValue('TRADE_RECURRING_TOPUP_CAP'),
    ...(process.env.LOCAL_STACK_TRADE_OPS_METRICS_WINDOW === 'off'
      ? {}
      : { TRADE_OPS_METRICS_WINDOW_SECONDS: testValue('TRADE_OPS_METRICS_WINDOW_SECONDS') }),
    TRADE_COPY_PLACE_MIRROR: 'on',
    TRADE_ALGO_JOBS_ENABLED: process.env.LOCAL_STACK_TRADE_ALGO_JOBS === 'off' ? 'off' : 'on',
    ...(process.env.LOCAL_STACK_TEST_REGION_SERVED === 'off' ? { INTAFACED_TEST_BUSINESS_BLOCKS: 'TEST:AA' } : {}),
    TRADE_OTC_DESK_LAW: otcDeskLaw(),
    TRADE_OTC_MAKER_DIRECTORY: otcMakerDirectory(),
    TRADE_OTC_CONVERT_BOUNDS: otcConvertBounds(),
    TRADE_OTC_MIDS: testValue('TRADE_OTC_MIDS'),
    ...(process.env.LOCAL_STACK_TRADE_DEVELOPER_HOSTS === 'off'
      ? {}
      : { TRADE_DEVELOPER_HOSTS: developerHosts(), TRADE_DEVELOPER_STREAM_HOSTS: testValue('TRADE_DEVELOPER_STREAM_HOSTS') }),
    ...(process.env.LOCAL_STACK_TRADE_DEVELOPER_REGIONAL_RULE === 'off'
      ? {}
      : { TRADE_DEVELOPER_REGIONAL_RULE: testValue('TRADE_DEVELOPER_REGIONAL_RULE') }),
    ...(process.env.LOCAL_STACK_TRADE_DEVELOPER_DATA_TERMS === 'off'
      ? {}
      : { TRADE_DEVELOPER_DATA_TERMS: testValue('TRADE_DEVELOPER_DATA_TERMS') }),
    ...(userVenueSwitchOn(process.env.LOCAL_STACK_USER_VENUE)
      ? {
          TRADE_USER_VENUE_URL: urlOf('test-venue'),
          ...(userVenueCount(process.env.LOCAL_STACK_USER_VENUE) === 2 ? { TRADE_USER_VENUE_URLS: urlOf('test-venue-b') } : {}),
          // External: J-cex-spot-16: the TEST markets the other venue journeys trade, listed as a LOCAL TEST seed (svc-trade
          // venue/venue-listing.ts): BTC-USDC and every TEST perpetual the venue lists, one file each in
          // packages/venue-sim/src/instruments/ (each file names the journey that trades it). ETH-USDC is left unlisted,
          // for two operators to review.
          // PURR-USDC: the one spot pair Hyperliquid's test network trades every day, so the beta's spot desk shows a live book, tape and chart; the TEST venue lists no
          // PURR-USDC, so the seed skips it there.
          // On Hyperliquid's test network, the live stock, index and gold perpetuals of its `xyz` HIP-3 DEX
          // (local-test-venue.mjs HL_TESTNET_PERP_DEXS); the TEST venue lists none of them, so the seed skips them there.
          // Hyperliquid's test network gets no BTC-USDC: that pair has no bids, one stray ask far below BTC and no print since
          // 10 Nov 2026, so it showed a BTC price ten times below the venue's BTC perpetual. The seed delists it on a kept
          // database (svc-trade seedTestListings). A replay of the test network (`hl-recorded`) lists what the live run did.
          TRADE_USER_VENUE_TEST_LISTINGS: [
            ...(userVenueKind(process.env.LOCAL_STACK_USER_VENUE)?.startsWith('hl-') ? [] : ['BTC-USDC']),
            'PURR-USDC',
            ...testVenuePerpetuals(),
            'xyz:TSLA-PERP,xyz:NVDA-PERP,xyz:AAPL-PERP,xyz:XYZ100-PERP,xyz:GOLD-PERP,xyz:SILVER-PERP',
          ].join(','),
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
          TRADE_BUILDER_FEE_POSTER: process.env.LOCAL_STACK_BUILDER_FEE_POSTER === 'off' ? 'off' : 'on',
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
