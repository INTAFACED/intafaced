/**
 * External: Circle's own number for each network that USDC goes to over CCTP, the same on a network and on its test network
 * (developers.circle.com/cctp/concepts/supported-chains-and-domains, read on 1 January 2027). By the network's chain id. What a wallet signs names a
 * network only by this number, so the page that asks for the signature reads it here too. A network that isn't here can't be withdrawn to.
 */
export const CIRCLE_DOMAIN_OF: Readonly<Record<number, number>> = {
  1: 0,
  11_155_111: 0,
  43_114: 1,
  43_113: 1,
  10: 2,
  11_155_420: 2,
  42_161: 3,
  421_614: 3,
  8_453: 6,
  84_532: 6,
  137: 7,
  80_002: 7,
};
