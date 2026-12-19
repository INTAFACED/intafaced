import type { CryptoChainPort } from './chain-port.js';
import type { DepositAddressRecord } from './deposit-address-store.js';

export interface OpenCryptoPayment {
  readonly paymentId: string;
  readonly assetId: string;
  readonly address?: string;
  readonly recordedAddress?: string;
  readonly createdAt?: Date;
}

export interface WatchRestoreChain extends Pick<CryptoChainPort, 'acceptanceAddress' | 'watchAddress'> {
  restoreRecordedDepositAddress?(input: {
    readonly paymentId: string;
    readonly assetId: string;
    readonly recordedAddress: string;
  }): Promise<DepositAddressRecord>;
  scanSince?(address: string, createdAt: Date): void;
}

export async function restoreOpenDepositWatches(
  chain: WatchRestoreChain,
  listOpen: () => Promise<readonly OpenCryptoPayment[]>,
  log: (message: string, extra?: Record<string, unknown>) => void,
): Promise<number> {
  let restored = 0;
  for (const open of await listOpen()) {
    try {
      let address: string | null;
      if (open.address) {
        address = await chain.watchAddress(open.paymentId, open.assetId, open.address);
      } else if (open.recordedAddress) {
        if (chain.restoreRecordedDepositAddress) {
          ({ address } = await chain.restoreRecordedDepositAddress({
            paymentId: open.paymentId,
            assetId: open.assetId,
            recordedAddress: open.recordedAddress,
          }));
        } else {
          address = await chain.watchAddress(open.paymentId, open.assetId, open.recordedAddress);
        }
      } else {
        address = await chain.acceptanceAddress(open.paymentId, open.assetId);
      }
      if (address && open.createdAt) chain.scanSince?.(address, open.createdAt);
      restored += 1;
    } catch (err) {
      log('could not restore a deposit watch', { paymentId: open.paymentId, assetId: open.assetId, error: String(err) });
    }
  }
  return restored;
}
