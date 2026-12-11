import type { CryptoChainPort } from './chain-port.js';
import type { DepositAddressRecord } from './deposit-address-store.js';

export interface OpenCryptoPayment {
  readonly paymentId: string;
  readonly assetId: string;
  /** A business's own receiving address (launch money model): watched as given, never derived. */
  readonly address?: string;
  /**
   * Address already recorded on an open payment (`payments.rail_ref`) before restart.
   * When it matches the source's primary derivation (`offset = 0`), restore journals it as
   * assigned so subsequent `authorize` polls succeed on the original address; only a real
   * mismatch (such as an unproven legacy collision walk) is marked unavailable while still
   * watching and reserving `recordedAddress`.
   */
  readonly recordedAddress?: string;
}

export interface WatchRestoreChain extends Pick<CryptoChainPort, 'acceptanceAddress' | 'watchAddress'> {
  restoreRecordedDepositAddress?(input: {
    readonly paymentId: string;
    readonly assetId: string;
    readonly recordedAddress: string;
  }): Promise<DepositAddressRecord>;
}

/**
 * The watch set lives in the chain object's memory, so a restart empties it. Re-register every payment still waiting for a
 * deposit; journalled payments load their exact original assignment, merchant-owned addresses watch as given, and pre-journal
 * open payments with a recorded address verify against offset 0 (or preserve their watch as unavailable on a real mismatch).
 * A payment whose asset this chain no longer carries is logged and skipped, not allowed to block the rest.
 */
export async function restoreOpenDepositWatches(
  chain: WatchRestoreChain,
  listOpen: () => Promise<readonly OpenCryptoPayment[]>,
  log: (message: string, extra?: Record<string, unknown>) => void,
): Promise<number> {
  let restored = 0;
  for (const open of await listOpen()) {
    try {
      if (open.address) {
        await chain.watchAddress(open.paymentId, open.assetId, open.address);
      } else if (open.recordedAddress) {
        if (chain.restoreRecordedDepositAddress) {
          await chain.restoreRecordedDepositAddress({
            paymentId: open.paymentId,
            assetId: open.assetId,
            recordedAddress: open.recordedAddress,
          });
        } else {
          await chain.watchAddress(open.paymentId, open.assetId, open.recordedAddress);
        }
      } else {
        await chain.acceptanceAddress(open.paymentId, open.assetId);
      }
      restored += 1;
    } catch (err) {
      log('could not restore a deposit watch', { paymentId: open.paymentId, assetId: open.assetId, error: String(err) });
    }
  }
  return restored;
}
