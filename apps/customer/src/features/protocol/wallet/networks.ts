/** The networks a wallet may never have heard of, as it has to be told them (EIP-3085). To know a network lets nothing be signed on it. */
import { networkLabel } from '@intafaced/contracts/protocol-blockers';
import { toHexChainId } from '../../../shared/eip1193';

const AT: Readonly<Record<number, { readonly rpc: string; readonly explorer: string }>> = {
  8453: { rpc: 'https://mainnet.base.org', explorer: 'https://basescan.org' },
  84532: { rpc: 'https://sepolia.base.org', explorer: 'https://sepolia.basescan.org' },
  421614: { rpc: 'https://sepolia-rollup.arbitrum.io/rpc', explorer: 'https://sepolia.arbiscan.io' },
};
export function addable(chainId: number) {
  const at = Object.hasOwn(AT, chainId) ? AT[chainId] : undefined;
  return at
    ? {
        chainId: toHexChainId(chainId),
        chainName: networkLabel(chainId).name,
        nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
        rpcUrls: [at.rpc],
        blockExplorerUrls: [at.explorer],
      }
    : null;
}

/** External: EIP-3085's "unrecognized chain". A phone's MetaMask puts it one level deeper. */
const UNKNOWN_CHAIN = 4902;
export function isUnknownChain(error: unknown): boolean {
  const { code, data } = (typeof error === 'object' && error !== null ? error : {}) as {
    code?: unknown;
    data?: { originalError?: { code?: unknown } };
  };
  return code === UNKNOWN_CHAIN || data?.originalError?.code === UNKNOWN_CHAIN;
}
