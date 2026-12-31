import { startedVenueKind, testVenuePerpetuals, userVenueKind } from './local-test-venue.mjs';

/**
 * External: What Hyperliquid's test network really trades, read on 22 December 2026. In three reads over 14 minutes each
 * of these traded more than $1,000 in a day, stood within 1% of the reference price, cost under 1% to buy and sell $100
 * of, and had traded in at least 6 of the last 25 hours, so its day chart moves. The other hundred or so stand still.
 * Most traded first.
 */
const TRADED_COINS =
  'BTC ETH SOL NEAR AVAX DOGE BNB PUMP WLD ADA APT SUI XMR ONDO INJ ARB LIT ATOM VVV AAVE ACE kPEPE SNX FIL ICP FARTCOIN FET ALGO ' +
  'SUSHI HBAR TRUMP CC POL CAKE COMP LDO ETC TIA kSHIB GALA JUP EIGEN JTO GRAM PENDLE USELESS WIF kBONK IMX ZRO FOGO KAS STX RENDER ' +
  'XLM KAITO xyz:NVDA';

/** The beta lists these. The recorded and simulated stacks keep the short list their recordings were made with. */
const listsTradedMarkets = (env) =>
  userVenueKind(env.LOCAL_STACK_USER_VENUE) === 'hl-testnet' && env.LOCAL_STACK_VENUE_LISTINGS === 'traded';

const listsEveryMarket = (env) => userVenueKind(env.LOCAL_STACK_USER_VENUE) === 'practice';

/** How long the trade service waits between two markets when it reads their day charts. Practice answers from what it hears live and its reader keeps the exchange's allowance, so there the shortest pace asks the exchange for nothing more. At 5 seconds one round of 346 markets took 29 minutes, and after a start each needs two. */
export function dayLinesPace(env) {
  if (startedVenueKind(env.LOCAL_STACK_USER_VENUE) === 'practice-test' || listsEveryMarket(env))
    return { TRADE_VENUE_DAY_LINES_PACE_MS: '1000' };
  return listsTradedMarkets(env) ? { TRADE_VENUE_DAY_LINES_PACE_MS: '12000' } : {};
}

/** The venue markets the seed lists. One that leaves this list is delisted: a position in it can then only be closed. */
export function venueListings(env) {
  // Practice trades what the real market trades: every perpetual its reader follows, and the coins a person can own there.
  if (listsEveryMarket(env)) return ['*'];
  if (listsTradedMarkets(env)) return [...TRADED_COINS.split(' ').map((coin) => `${coin}-PERP`), 'PURR-USDC'];
  return [
    ...(userVenueKind(env.LOCAL_STACK_USER_VENUE)?.startsWith('hl-') ? [] : ['BTC-USDC']),
    'PURR-USDC',
    ...testVenuePerpetuals(),
    ...['TSLA', 'NVDA', 'AAPL', 'XYZ100', 'GOLD', 'SILVER'].map((name) => `xyz:${name}-PERP`),
  ];
}
