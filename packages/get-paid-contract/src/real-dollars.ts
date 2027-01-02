/**
 * Where the real dollars are. Facts and no code. Two files may load it: the start of svc-get-paid, behind the founders' lock, and what the app's wallet may
 * sign for a payment link, in a build for real money (tooling/ci/boundary-scan.mjs holds both).
 * External: developers.circle.com/stablecoins/usdc-contract-addresses, read 2 January 2027.
 */
export const REAL_DOLLARS = {
  chainId: 8_453,
  network: 'Base',
  coin: 'USDC',
  token: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
} as const;
