/**
 * TEST values, on the try link only: how far a market order, and a stop or a close, may fill from the price. The owner sets both for our service, which
 * doesn't publish them yet. Before this reaches anybody they come from the public list of markets, and this file goes.
 */
export const MARKET_SLIPPAGE_BPS = 150;
export const CLOSE_SLIPPAGE_BPS = 1000;
/** Our fee on each order, as our service counts it (`builderFeeBps` in the public fees), and the made-up address that earns it here. */
export const BUILDER_FEE_BPS = '0.5';
export const BUILDER = '0x000000000000000000000000000000000000b0a7';
export const START = '10000';
/** Named in what is signed. No wallet signs here, and no chain is asked. */
export const CHAIN_ID = 421_614;
