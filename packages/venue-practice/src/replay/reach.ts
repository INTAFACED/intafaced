const MINUTE_MS = 60_000;
/** Hyperliquid keeps up to 5,000 1-minute candles (~83.3h). Stay safely inside with lead bars. */
export const CANDLE_REACH_MS = 4_800 * MINUTE_MS;
