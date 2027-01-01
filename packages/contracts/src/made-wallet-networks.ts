import { BETA_TESTNET_CHAIN_IDS } from '@intafaced/config/test-networks';

/**
 * Whether a made wallet may send there. For now only where money is worth nothing, by the list that keeps the whole beta off every real network.
 * In a file of its own, because a page asks it before it loads anything that signs or sends.
 */
export const madeWalletSendsOn = (chainId: number): boolean => BETA_TESTNET_CHAIN_IDS.has(chainId);
