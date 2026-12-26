/**
 * Every real place outside that this service asks. **No other file may name one:** who reads there has to be allowed to, and that is decided
 * for this file.
 */
export const EXCHANGE = {
  api: 'https://api.hyperliquid.xyz',
  /** The chain's own explorer: what an address signed. */
  explorer: 'https://rpc.hyperliquid.xyz',
  /** One file per app and day. */
  files: 'https://stats-data.hyperliquid.xyz',
  /** Arbitrum's public node: the chain on the other side of the exchange's bridge. */
  arbitrum: 'https://arb1.arbitrum.io/rpc',
} as const;
