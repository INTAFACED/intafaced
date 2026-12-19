import type { RailEvent } from './rail-adapter.js';
import { MemoryChain, type CryptoChainPort } from './chain-port.js';

export async function feedSandboxChain(chain: CryptoChainPort, event: RailEvent | null): Promise<boolean> {
  if (!(chain instanceof MemoryChain) || !event?.chain) return false;
  const txHash = event.chain.txHash;
  const known = (await chain.inboundTransfers(event.railRef)).find((t) => t.txHash === txHash);
  if (event.type === 'chain.reorged') {
    if (!known) return false;
    chain.setConfirmations(event.railRef, 0, txHash);
    return true;
  }
  if (event.type !== 'captured' || event.amount === undefined || event.amount <= 0n || !event.assetId) return false;
  if (known && known.confirmations >= event.chain.confirmations) return false;
  chain.creditAnother({
    address: event.railRef,
    assetId: event.assetId,
    amount: event.amount,
    from: '',
    confirmations: event.chain.confirmations,
    txHash,
  });
  return true;
}
