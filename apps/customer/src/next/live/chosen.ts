import { EMBEDDED_WALLET_RDNS } from '../../features/protocol/embedded-wallet/embedded-provider';
import type { DiscoveredWallet } from '../../shared/eip1193';

/** The other wallet somebody chose to trade with on this device, while their browser still has it. */
export const chosenOf = (wallets: readonly DiscoveredWallet[], rdns: string | null): DiscoveredWallet | null =>
  (rdns && rdns !== EMBEDDED_WALLET_RDNS && wallets.find((one) => one.info.rdns === rdns)) || null;
