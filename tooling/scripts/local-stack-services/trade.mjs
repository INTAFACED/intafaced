import { edgeRooms } from '../../beta/beta-rooms-list.mjs';
import { userVenueCount, userVenueKind, userVenueSwitchOn } from '../local-test-venue.mjs';
import { loadProfile } from '../owner-settings.mjs';
import { dayLinesPace, venueListings } from '../local-test-listings.mjs';
import { NOT_ASKED_AGAIN, REMEMBERED, shortWayIn } from '../short-way-in.mjs';

function liveOutsideSource(name) {
  return process.env.LOCAL_STACK_DESK_OUTSIDE_SOURCES === 'on' ? name : '';
}

function testValue(name) {
  const entry = loadProfile().values[name];
  if (!entry) throw new Error(`${name} is missing from tooling/profiles/test-owner-values/trade.json.`);
  return entry.value;
}

export default ({ c, secrets, dbUrl, urlOf, PORTS, PUBLIC_ORIGIN }) => ({
  name: 'trade',
  env: () => ({
    ...c('svc-trade', PORTS.trade),
    ...(shortWayIn(PUBLIC_ORIGIN) ? NOT_ASKED_AGAIN : {}),
    DATABASE_URL: dbUrl('svc_trade', secrets),
    LEDGER_URL: urlOf('ledger'),
    TRADE_COIN_FACTS_SOURCE: liveOutsideSource('coingecko'),
    TRADE_DAY_RATES_SOURCE: liveOutsideSource('ecb'),
    IDENTITY_URL: urlOf('identity'),
    ...(process.env.LOCAL_STACK_PROTOCOL_EMBEDDED_WALLET === 'turnkey' ||
    ['hl-testnet', 'practice'].includes(userVenueKind(process.env.LOCAL_STACK_USER_VENUE))
      ? { PROTOCOL_URL: urlOf('protocol') }
      : {}),
    PROTOCOL_PQ_ACCOUNT_URL: urlOf('protocol'),
    BANK_URL: urlOf('bank'),
    NOTIFY_URL: urlOf('notify'),
    IDENTITY_ADMISSION_SECRET: secrets.tradeAdmission,
    TEST_AGE_DOOR: 'on',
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
    TRADE_CONVERT_ENABLED: 'true',
    TRADE_CONVERT_ACCEPT_WINDOW_MS: testValue('TRADE_CONVERT_ACCEPT_WINDOW_MS'),
    // LOCAL TEST, not an owner decision (option B, 2026-10-13): the dead-man switch (cancel-all-after) timeouts, in
    // seconds, as retail exchanges publish them (OKX accepts 10 to 120). Without them arming refuses
    // trade.cancel_all_after_unset.
    TRADE_CANCEL_ALL_AFTER_TIMEOUTS_SEC: '10,30,60,120',
    TRADE_MARGIN_USE_WARN_LEVELS: testValue('TRADE_MARGIN_USE_WARN_LEVELS'),
    // LOCAL TEST, not an owner decision: how often the fee tier snapshot job looks for a due snapshot. It runs a
    // snapshot only when the schedule in force has a tier programme with a snapshot time (spot/fee-tier-jobs.ts), so
    // with the boot schedule below it does nothing; J-cex-spot-10 #5-#6 publishes a TEST programme. Blank is off.
    TRADE_FEE_TIER_JOBS_INTERVAL_MS: '5000',
    TRADE_VIP_PROOF_KEY: secrets.tradeVipProofKey,
    TRADE_AGENT_KEY_SEED: secrets.tradeAgentKeySeed,
    // Blank is off: no order asks which partner desk its owner is in, and none carries a leader's part (beta-host.mjs leaders-part).
    TRADE_PARTNER_DESK_URL: process.env.LOCAL_STACK_PARTNER_DESK_URL?.trim() ?? '',
    TRADE_PARTNER_DESK_SECRET: secrets.tradePartnerDesk,
    // LOCAL TEST, not an owner decision (option B, 2026-10-13). Fee schedule reference: OKX's public
    // regular-user spot tier, maker 8 bps, taker 10 bps, no maker rebate (makerRebateBps omitted).
    // Without it the fee pages refuse trade.fee_schedule_blank (services/svc-trade/src/spot/fee-schedule.ts).
    // The perpetual block is LOCAL TEST too: the regular-tier perpetual rates OKX is widely reported to publish,
    // maker 2 bps and taker 5 bps (not checked against its own page).
    TRADE_FEE_SCHEDULE: JSON.stringify({
      published: true,
      version: 'local-test:okx-regular-spot-reference',
      makerBps: '8',
      takerBps: '10',
      perpetual: { makerBps: '2', takerBps: '5' },
    }),
    TRADE_FUTURES_ENABLED: 'true',
    TRADE_FUTURES_TEST_SEED: process.env.LOCAL_STACK_TEST_MARKETS === 'off' ? 'false' : 'true',
    // LOCAL TEST, not owner decisions: the charts module's fallback feed source list and its audit export row limit
    // (J-charts-desk-19 #3 #4). `LOCAL_STACK_TRADE_CHART_FALLBACK=blank` on a restart leaves the list blank, so a switch
    // to a fallback refuses trade.chart_feed.fallback_sources_unset. Production stays blank until the owner sets both.
    TRADE_CHART_FEED_FALLBACK_SOURCES:
      process.env.LOCAL_STACK_TRADE_CHART_FALLBACK === 'blank' ? '' : testValue('TRADE_CHART_FEED_FALLBACK_SOURCES'),
    TRADE_CHART_CONTROL_EXPORT_ROW_LIMIT: testValue('TRADE_CHART_CONTROL_EXPORT_ROW_LIMIT'),
    // LOCAL TEST, not an owner decision: the lowest tier that may create a bot. Blank refuses every bot
    // (trade.bots_verification_level_not_set, algo/bots-verification.ts), which a unit test keeps proving.
    // `LOCAL_STACK_TRADE_BOTS_LEVEL=blank` on a restart leaves it blank, so J-copy-bots-otc-14 #2 sees every bot refused.
    TRADE_BOTS_VERIFICATION_LEVEL: process.env.LOCAL_STACK_TRADE_BOTS_LEVEL === 'blank' ? '' : testValue('TRADE_BOTS_VERIFICATION_LEVEL'),
    // LOCAL TEST, not an owner decision: the cap on what one recurring buy may invest in all once topped up by API (owner
    // setting trade.recurring_topup_cap). Blank refuses every top-up (trade.recurring_topup_cap_unset, recurring/policy.ts);
    // production stays blank until the owner sets it.
    TRADE_RECURRING_TOPUP_CAP: testValue('TRADE_RECURRING_TOPUP_CAP'),
    // LOCAL TEST, not an owner decision: the jobs that move a recurring buy and a person's own agent plan
    // run on TEST money. Production leaves them off until an operator turns them on.
    // LOCAL_STACK_TRADE_ALGO_JOBS=off restarts trade with them off.
    TRADE_ALGO_JOBS_ENABLED: process.env.LOCAL_STACK_TRADE_ALGO_JOBS === 'off' ? 'off' : 'on',
    // LOCAL TEST only: `LOCAL_STACK_TEST_REGION_SERVED=off` on a restart adds a TEST business block for the TEST region AA
    // (packages/config jurisdiction.ts testBusinessBlocksFromEnv), and edge.mjs then stamps every request from AA, so the
    // venue door's region gate blocks this account, named on the gated list (J-derivatives-01 #2), as bank.mjs does.
    ...(process.env.LOCAL_STACK_TEST_REGION_SERVED === 'off' ? { INTAFACED_TEST_BUSINESS_BLOCKS: 'TEST:AA' } : {}),
    ...(userVenueSwitchOn(process.env.LOCAL_STACK_USER_VENUE)
      ? {
          TRADE_USER_VENUE_URL: urlOf('test-venue'),
          ...(shortWayIn(PUBLIC_ORIGIN) ? REMEMBERED : {}),
          ...(userVenueCount(process.env.LOCAL_STACK_USER_VENUE) === 2 ? { TRADE_USER_VENUE_URLS: urlOf('test-venue-b') } : {}),
          TRADE_USER_VENUE_TEST_LISTINGS: venueListings(process.env).join(','),
          ...dayLinesPace(process.env),
          TRADE_USER_VENUE_ELIGIBILITY_LEVEL:
            process.env.LOCAL_STACK_USER_VENUE_ELIGIBILITY === 'off' ? '' : testValue('TRADE_USER_VENUE_ELIGIBILITY_LEVEL'),
          TRADE_USER_VENUE_BUILDER_ADDRESS: testValue('TRADE_USER_VENUE_BUILDER_ADDRESS'),
          TRADE_USER_VENUE_BUILDER_FEE_BPS:
            process.env.LOCAL_STACK_USER_VENUE_BUILDER_FEE === 'off' ? '' : testValue('TRADE_USER_VENUE_BUILDER_FEE_BPS'),
          TRADE_USER_VENUE_SALE_FEE_BPS: testValue('TRADE_USER_VENUE_SALE_FEE_BPS'),
          TRADE_USER_VENUE_WAITING_FEE_BPS: testValue('TRADE_USER_VENUE_WAITING_FEE_BPS'),
          TRADE_USER_VENUE_REFERRAL_CODE: testValue('TRADE_USER_VENUE_REFERRAL_CODE'),
          TRADE_AGENT_ACCOUNT_CEILING:
            process.env.LOCAL_STACK_AGENT_ACCOUNT_CEILING === 'off' ? '' : testValue('TRADE_AGENT_ACCOUNT_CEILING'),
          TRADE_AGENT_ACCOUNT_ASSET: testValue('TRADE_AGENT_ACCOUNT_ASSET'),
          TRADE_PROTECTION_ENGINE_INTERVAL_MS: '1000',
          ...(['hl-testnet', 'practice'].includes(userVenueKind(process.env.LOCAL_STACK_USER_VENUE))
            ? {
                TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS: '15000',
                TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE: '8',
                TRADE_PROFIT_LOCK_READ_EVERY_MS: '300000',
              }
            : // A venue that plays on this machine has no limit, so a walk waits for nothing.
              {
                TRADE_VENUE_BALANCE_WATCH_INTERVAL_MS: '1000',
                TRADE_VENUE_BALANCE_WATCH_ACCOUNTS_PER_MINUTE: '120',
                TRADE_PROFIT_LOCK_READ_EVERY_MS: '0',
              }),
          TRADE_AGENT_MAX_ORDER_NOTIONAL: testValue('TRADE_AGENT_MAX_ORDER_NOTIONAL'),
          TRADE_AGENT_WORST_PRICE_BPS: testValue('TRADE_AGENT_WORST_PRICE_BPS'),
          TRADE_AGENT_MARKETS: [testValue('TRADE_AGENT_MARKETS'), process.env.LOCAL_STACK_AGENT_MARKETS_ADD?.trim()]
            .filter(Boolean)
            .join(','),
          TRADE_AGENT_MAX_LEVERAGE: testValue('TRADE_AGENT_MAX_LEVERAGE'),
          TRADE_AGENT_MAX_DAILY_LOSS: testValue('TRADE_AGENT_MAX_DAILY_LOSS'),
          TRADE_QUANT_LIVE: 'on',
          TRADE_QUANT_LIVE_HEARTBEAT_MS: testValue('TRADE_QUANT_LIVE_HEARTBEAT_MS'),
          // Strategies that trade by themselves: off, also on the beta, until whoever starts this stack asks for them.
          TRADE_STRATEGY_RUNS: process.env.LOCAL_STACK_STRATEGY_RUNS === 'on' ? 'on' : '',
          TRADE_STRATEGY_MAX_ORDER_NOTIONAL: testValue('TRADE_STRATEGY_MAX_ORDER_NOTIONAL'),
          TRADE_LAB_URL: edgeRooms().LAB_URL ?? '',
          // Copying a trader by itself: off, also on the beta, until whoever starts this stack asks for it beside the strategies.
          TRADE_FOLLOW_URL: process.env.LOCAL_STACK_FOLLOW_RUNS === 'on' ? (edgeRooms().FOLLOW_URL ?? '') : '',
          TRADE_ONCHAIN_DESK_URL: edgeRooms().ONCHAIN_DESK_URL ?? '',
          TRADE_PERSONAL_PAY_URL: edgeRooms().PERSONAL_PAY_URL ?? '',
          TRADE_MONEY_URL: edgeRooms().MONEY_URL ?? '',
          TRADE_USER_VENUE_ORDERS_PAGE_MAX:
            process.env.LOCAL_STACK_USER_VENUE_ORDERS_PAGE_MAX === 'off' ? '' : testValue('TRADE_USER_VENUE_ORDERS_PAGE_MAX'),
          // A fee paid in practice money is never INTAFACED's money, so none of it reaches the ledger.
          TRADE_BUILDER_FEE_POSTER:
            process.env.LOCAL_STACK_BUILDER_FEE_POSTER === 'off' || userVenueKind(process.env.LOCAL_STACK_USER_VENUE) === 'practice'
              ? 'off'
              : 'on',
          TRADE_BUILDER_FEE_POSTER_INTERVAL_MS: ['hl-testnet', 'practice'].includes(userVenueKind(process.env.LOCAL_STACK_USER_VENUE))
            ? '30000'
            : '2000',
          ...(['hl-testnet', 'practice'].includes(userVenueKind(process.env.LOCAL_STACK_USER_VENUE))
            ? {
                TRADE_BUILDER_FEE_POSTER_ACCOUNTS_PER_MINUTE: '3',
                TRADE_BUILDER_FEE_RECON_ACCOUNTS_PER_MINUTE: '2',
                TRADE_BUILDER_FEE_RECON_INTERVAL_MS: '3600000',
              }
            : {
                TRADE_BUILDER_FEE_POSTER_ACCOUNTS_PER_MINUTE: '100000',
                TRADE_BUILDER_FEE_RECON_ACCOUNTS_PER_MINUTE: '100000',
                TRADE_BUILDER_FEE_RECON_INTERVAL_MS: '300000',
              }),
          TRADE_BUILDER_FEE_COLLECT_INTERVAL_MS: '2000',
          TRADE_BUILDER_MODE_CHECK_INTERVAL_MS: '2000',
          TRADE_BUILDER_MODE_ALERT_CONTACT: testValue('TRADE_BUILDER_MODE_ALERT_CONTACT'),
          TRADE_OWN_FUNDS_FLOAT: testValue('TRADE_OWN_FUNDS_FLOAT'),
          TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS: testValue('TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS'),
          TRADE_OWN_FUNDS_WALLET: testValue('TRADE_OWN_FUNDS_WALLET'),
          TRADE_BUILDER_KEY_SEED: testValue('TRADE_BUILDER_KEY_SEED'),
          ...(['hl-testnet', 'hl-recorded', 'practice'].includes(userVenueKind(process.env.LOCAL_STACK_USER_VENUE))
            ? {
                TRADE_OWN_FUNDS_SWEEP_INTERVAL_MS: '60000',
                TRADE_BUILDER_MODE_CHECK_INTERVAL_MS: '60000',
                TRADE_BUILDER_FEE_COLLECT_INTERVAL_MS: '60000',
              }
            : {}),
        }
      : {}),
  }),
});
