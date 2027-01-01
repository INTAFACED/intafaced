import { BETA_TESTNET_CHAIN_IDS } from '@intafaced/config/test-networks';

/**
 * Whether a made wallet may send there. For now only where money is worth nothing, by the list that keeps the whole beta off every real network.
 * In a file of its own, because a page asks it before it loads anything that signs or sends.
 */
export const madeWalletSendsOn = (chainId: number): boolean => BETA_TESTNET_CHAIN_IDS.has(chainId);

/**
 * So much of a network's own coin the fee of one transaction of a made wallet may cost, and never more: no transaction of this app takes as much. A node that
 * asks for more is wrong. The page holds it, and our service again before it is signed and before it goes out.
 */
export const mostFeeOn = (chainId: number): bigint => (madeWalletSendsOn(chainId) ? 10n ** 17n : 10n ** 16n);
