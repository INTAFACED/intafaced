/**
 * Local TEST option contracts: paper ones, and one live one whose orders stay refused (below). Not production config, and
 * not a launch listing.
 *
 * `local-test-gates.mjs apply` lists these so a tester can review and place a paper option order (#12722). A paper order
 * takes no hold, posts nothing to the ledger and never reaches the matching engine (svc-trade `placePaperOrderIsolated`).
 * The rows are `paper`, not `test`: the beta's stack hides the journeys' `test` fixtures, and these are for its testers.
 * The owner's settlement values stay blank, so live options stay refused: each row carries its own labelled TEST fixing,
 * which prices nothing. The database name must look local or test, and NODE_ENV production refuses.
 */
import { SeedRefusal } from './seed-futures-test-listing.mjs';

export { localTestDatabaseUrl } from './seed-spot-test-listing.mjs';

const DAY_MS = 86_400_000;

const contract = (baseAsset, strike, optionType, expiresInDays, quote) =>
  Object.freeze({
    /** BASE/QUOTE, the one format every listed symbol keeps (J-developer-01 #4). */
    symbol: `TEST${baseAsset}${strike}${optionType === 'call' ? 'C' : 'P'}/USDC`,
    baseAsset,
    quoteAsset: 'USDC',
    displayName: `TEST paper ${optionType} on ${baseAsset} at ${strike}`,
    optionType,
    strike,
    /** Days from the seed to the expiry, so a contract is open on every run. */
    expiresInDays,
    quote,
  });

/**
 * Illustrative TEST figures, the same on every run: no market prices these contracts. Ratios, not percents. The chance
 * of profit and the delta were both worked out once, off line, from the same numbers: the underlying at 60,000 (BTC) or
 * 2,000 (ETH), the volatility named, the days to expiry, no interest rate; delta is signed, a put's below zero.
 */
const figures = (bid, ask, iv, openInterest, volume, buy, sell, delta) =>
  Object.freeze({ bid, ask, iv, openInterest, volume, chanceOfProfit: { buy, sell }, delta });

export const TEST_OPTION_LISTINGS = Object.freeze([
  contract('BTC', '55000', 'call', 30, figures('6600', '6810', '0.56', '162', '67', '0.3954', '0.5965', '0.7331')),
  contract('BTC', '55000', 'put', 30, figures('1680', '1730', '0.56', '631', '291', '0.2544', '0.7437', '-0.2669')),
  contract('BTC', '65000', 'call', 30, figures('1830', '1890', '0.54', '845', '312', '0.2178', '0.7805', '0.3301')),
  contract('BTC', '65000', 'put', 30, figures('6760', '6960', '0.54', '122', '73', '0.4455', '0.5457', '-0.6699')),
  contract('ETH', '2000', 'call', 90, figures('264', '272', '0.68', '410', '58', '0.2924', '0.704', '0.567')),
  contract('ETH', '2000', 'put', 90, figures('264', '272', '0.68', '377', '41', '0.3959', '0.5989', '-0.433')),
]);

/** svc-trade's `TRADE_OPTIONS_TEST_QUOTES`: each contract's TEST figures by symbol. */
export const testOptionQuotes = () => JSON.stringify(Object.fromEntries(TEST_OPTION_LISTINGS.map((l) => [l.symbol, l.quote])));

/**
 * svc-trade's `TRADE_PAPER_OPTIONS_TEST_UNDERLYING_MARKS`: the TEST underlying marks a paper position settles against at
 * expiry, the same numbers the figures above were worked out from.
 */
export const testUnderlyingMarks = () => JSON.stringify({ BTC: '60000', ETH: '2000' });

/**
 * The first month-end expiry at least `days` after `now`: the last Friday of its month at 08:00 UTC, the day and hour the
 * outside options market lists its monthly contracts on, so a paper contract's quote is that market's own contract on
 * the same terms (svc-trade `TRADE_OPTIONS_QUOTE_SOURCE`).
 */
export function testOptionExpiry(days, now = new Date()) {
  const earliest = new Date(now.getTime() + days * DAY_MS);
  for (let month = 0; ; month += 1) {
    const at = lastFridayAt8(earliest.getUTCFullYear(), earliest.getUTCMonth() + month);
    if (at.getTime() >= earliest.getTime()) return at;
  }
}

function lastFridayAt8(year, month) {
  const at = new Date(Date.UTC(year, month + 1, 0, 8));
  at.setUTCDate(at.getUTCDate() - ((at.getUTCDay() + 2) % 7));
  return at;
}

export async function insertOptionTestListing(sql, l) {
  const rows = await sql`
    INSERT INTO trade.markets (
      symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
      maker_bps, taker_bps, status, display_name, listed_at, paper, contract_size,
      option_type, option_style, option_strike, option_expiry_at, settlement_fixing
    ) VALUES (
      ${l.symbol}, ${l.baseAsset}, ${l.quoteAsset}, 'options', '0.01'::numeric, '0.1'::numeric,
      '0.1'::numeric, '0.05'::numeric, 0, 0, 'active', ${l.displayName}, now(), true, '1'::numeric,
      ${l.optionType}, 'european', ${l.strike}::numeric, ${testOptionExpiry(l.expiresInDays)}, 'TEST paper: no price source'
    )
    ON CONFLICT (symbol) DO UPDATE SET
      option_expiry_at = EXCLUDED.option_expiry_at,
      -- A cent: the outside market's quote, shown in dollars and cents, is a price the ticket takes.
      tick_size = EXCLUDED.tick_size,
      updated_at = now()
    WHERE trade.markets.kind = 'options' AND trade.markets.paper = true
    RETURNING id, symbol
  `;
  if (!rows[0]) throw new SeedRefusal(`refusing: ${l.symbol} already exists and is not a paper option. It was not overwritten.`);
  return rows[0];
}

/**
 * One TEST live (not paper) contract, so a tester sees what the chain does with a live one: it lists it marked Live and
 * its ticket refuses with the reason (J-charts-desk-24 #6). The owner's settlement values stay blank, so svc-trade still
 * refuses any order on it (`trade.unsettled_asset_class_listing`, spot/risk.ts `assertTradable`), runs no exercise for it
 * and gives it no TEST figures; on the beta, where the outside quote source is set, the chain shows that market's quote for
 * it, named, while its orders stay refused. The same call strikes and expiry as the BTC paper ones, so it lists beside them in the chain.
 */
const TEST_LIVE_OPTION_LISTING = Object.freeze({
  symbol: 'TESTBTC75000C/USDC',
  baseAsset: 'BTC',
  quoteAsset: 'USDC',
  displayName: 'TEST live call on BTC at 75000: orders refused until settlement rules are published',
  optionType: 'call',
  strike: '75000',
  expiresInDays: 30,
});

/** Lists the TEST live contract; a row of that symbol that is not this TEST live contract is refused, never overwritten. */
export async function insertLiveOptionTestListing(sql, l = TEST_LIVE_OPTION_LISTING) {
  const rows = await sql`
    INSERT INTO trade.markets (
      symbol, base_asset, quote_asset, kind, tick_size, lot_size, min_qty, min_notional,
      maker_bps, taker_bps, status, display_name, listed_at, paper, contract_size,
      option_type, option_style, option_strike, option_expiry_at, settlement_fixing
    ) VALUES (
      ${l.symbol}, ${l.baseAsset}, ${l.quoteAsset}, 'options', '0.5'::numeric, '0.1'::numeric,
      '0.1'::numeric, '0.05'::numeric, 0, 0, 'active', ${l.displayName}, now(), false, '1'::numeric,
      ${l.optionType}, 'european', ${l.strike}::numeric, ${testOptionExpiry(l.expiresInDays)}, 'TEST live: no price source'
    )
    ON CONFLICT (symbol) DO UPDATE SET
      option_expiry_at = EXCLUDED.option_expiry_at,
      updated_at = now()
    WHERE trade.markets.kind = 'options' AND trade.markets.paper = false AND trade.markets.display_name = ${l.displayName}
    RETURNING id, symbol
  `;
  if (!rows[0]) throw new SeedRefusal(`refusing: ${l.symbol} already exists and is not the TEST live option. It was not overwritten.`);
  return rows[0];
}
