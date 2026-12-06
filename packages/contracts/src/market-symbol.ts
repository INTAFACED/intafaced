/**
 * A market's symbol: the one rule every saved view record (watchlists, saved desk layouts, their link groups, chart
 * templates) checks a symbol against. A symbol names its market, not its venue: the venue door resolves a listed symbol
 * to its venue (`services/svc-trade/src/venue/user-venue-door.ts`), and the customer checks each symbol against the
 * listing before it is saved. Here a symbol is checked for shape only.
 *
 * The shapes:
 * - our own markets: `BASE/QUOTE` (`BTC/USDT`);
 * - the venue door's listing (`packages/venue-hyperliquid/src/core.ts`, `readMarkets` and `readDex`): a perpetual
 *   `COIN-PERP` (`BTC-PERP`), a named DEX's perpetual `dex:COIN-PERP` (`xyz:TSLA-PERP`), a spot pair `BASE-QUOTE`
 *   (`PURR-USDC`), and a pair whose display name collides, named by its pair index `BASE-QUOTE@n` (`PURR-USDC@5`).
 *
 * A desk link group may carry a perpetual by its base alone (`BTC`, `xyz:TSLA`): `linkedMarketSymbolSchema`.
 */
import { z } from 'zod';

/** One side of a symbol: a base, a quote or a coin. */
const PART = '[A-Za-z0-9._]{1,32}';
/** A named DEX's prefix, as the venue writes it (`xyz:`). */
const DEX = '[a-z0-9]{1,16}:';
/** Our own markets, exactly as every stored record before the venue's shapes was checked. */
const OURS = '[A-Za-z0-9._-]{1,32}\\/[A-Za-z0-9._:-]{1,32}';
/** The venue's listing: `COIN-PERP`, `dex:COIN-PERP`, `BASE-QUOTE` and `BASE-QUOTE@n`. */
const VENUE = `(?:${DEX})?${PART}-${PART}(?:@\\d{1,6})?`;
/** A link group's perpetual named by its base alone, as stored before: any one part with no `/`. */
const BASE_ALONE = '[A-Za-z0-9._:-]{1,32}';

export const MARKET_SYMBOL_PATTERN = new RegExp(`^(?:${OURS}|${VENUE})$`);
export const LINKED_MARKET_SYMBOL_PATTERN = new RegExp(`^(?:${OURS}|${VENUE}|${BASE_ALONE})$`);

/** A market's symbol, in any shape our markets or the venue's listing use. */
export const marketSymbolSchema = z.string().regex(MARKET_SYMBOL_PATTERN, 'symbol');
export type MarketSymbol = z.infer<typeof marketSymbolSchema>;

/** The market a desk link group carries: a market symbol, or a perpetual's base alone. */
export const linkedMarketSymbolSchema = z.string().regex(LINKED_MARKET_SYMBOL_PATTERN, 'symbol');
