import type { CryptoChainPort } from './chain-port.js';
import type { DepositAddressRecord, UnavailableDepositAddressRecord } from './deposit-address-store.js';

export interface OpenCryptoPayment {
  readonly paymentId: string;
  readonly assetId: string;
  /** A business's own receiving address (launch money model): watched as given, never derived. */
  readonly address?: string;
  /**
   * Address already recorded on an open payment (`payments.rail_ref`) before restart.
   * When absent from the durable deposit address journal (a legacy pre-journal payment whose
   * original index/walk is unproven), restore preserves open payment identity by watching
   * `recordedAddress` and marking it unavailable rather than guessing an index from a hash.
   */
  readonly recordedAddress?: string;
}

export interface WatchRestoreChain extends Pick<CryptoChainPort, 'acceptanceAddress' | 'watchAddress'> {
  getDepositAssignment?(paymentId: string, assetId: string): Promise<DepositAddressRecord | null>;
  markUnavailableDepositAddress?(input: {
    readonly paymentId: string;
    readonly assetId: string;
    readonly address?: string | null;
  }): Promise<UnavailableDepositAddressRecord>;
}

/**
 * The watch set lives in the chain object's memory, so a restart empties it. Re-register every payment still waiting for a
 * deposit; journalled payments load their exact original assignment, merchant-owned addresses watch as given, and legacy
 * unjournalled payments with a recorded address keep watching that address as unavailable without guessing an index from a
 * hash. A payment whose asset this chain no longer carries is logged and skipped, not allowed to block the rest.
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
        if (chain.getDepositAssignment && chain.markUnavailableDepositAddress) {
          const existing = await chain.getDepositAssignment(open.paymentId, open.assetId);
          if (existing?.status === 'assigned') {
            if (existing.address.toLowerCase() !== open.recordedAddress.toLowerCase()) {
              throw new Error(
                `open payment ${open.paymentId} recorded address ${open.recordedAddress} disagrees with journalled ${existing.address}`,
              );
            }
            await chain.acceptanceAddress(open.paymentId, open.assetId);
          } else {
            await chain.markUnavailableDepositAddress({
              paymentId: open.paymentId,
              assetId: open.assetId,
              address: open.recordedAddress,
            });
          }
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
