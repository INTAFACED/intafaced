/**
 * External: Hyperliquid keeps a person's futures money apart from their spot money and calls that balance `USDC-PERP`. No coin
 * has that name: the money in it is USDC. Everything a person reads says a coin through `coinName`; only a lookup in what the
 * exchange sent, or an instruction to it, uses the name it came with. A market such as `BTC-PERP` keeps its name.
 */
const FUTURES_DOLLARS = /^(USDC|USDT|USD)-PERP$/;

export const coinName = (asset: string): string => asset.replace(FUTURES_DOLLARS, '$1');

/** True for the dollars the exchange keeps for futures, which stand beside a spot balance of the same coin. */
export const isFuturesBalance = (asset: string): boolean => FUTURES_DOLLARS.test(asset);
