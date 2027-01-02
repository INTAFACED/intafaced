import type { HlMainnet } from './network.js';
import { HL_MAINNET_SIGNING } from './signing.js';

/**
 * Where the real exchange is. The only file in the repository that may say it and sign, and `start.ts` is the only one that may load it, behind the
 * founders' lock (tooling/ci/boundary-scan.mjs holds both). It holds facts and no code.
 * External: hyperliquid.gitbook.io, developers.circle.com/cctp/references/hypercore-contract-addresses and .../contract-addresses, read 1 January 2027.
 */
export const HL_MAINNET: HlMainnet = {
  signing: HL_MAINNET_SIGNING,
  venueId: 'hyperliquid',
  proofLevel: 'live',
  apiUrl: 'https://api.hyperliquid.xyz',
  walletChainId: 42_161,
  bridgePays: { chainId: 42_161, network: 'Arbitrum One', token: '0xaf88d065e77c8cc2239327c5edb3a432268e5831', tokenDecimals: 6 },
  circle: {
    hyperEvmRpcUrl: 'https://rpc.hyperliquid.xyz/evm',
    coreDepositWallet: '0x6b9e773128f453f5c2c60935ee2de2cbc5390a24',
    messageTransmitter: '0x81d40f21f12a8f0e3252bccb954d722d4c464b64',
    tokenMessenger: '0x28b5a0e9c621a5badaa536219b3a228c8168cf5d',
    chains: [
      {
        chainId: 42_161,
        network: 'Arbitrum One',
        token: '0xaf88d065e77c8cc2239327c5edb3a432268e5831',
        tokenDecimals: 6,
        domain: 3,
        rpcUrl: 'https://arb1.arbitrum.io/rpc',
        logRange: 400_000,
      },
      {
        chainId: 8_453,
        network: 'Base',
        token: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
        tokenDecimals: 6,
        domain: 6,
        rpcUrl: 'https://mainnet.base.org',
        logRange: 200,
      },
    ],
    deposit: {
      chainId: 42_161,
      network: 'Arbitrum One',
      token: '0xaf88d065e77c8cc2239327c5edb3a432268e5831',
      extension: '0xa95d9c1f655341597c94393fddc30cf3c08e4fce',
      forwarder: '0xb21d281dedb17ae5b501f6aa8256fe38c4e45757',
      feesUrl: 'https://iris-api.circle.com/v2/burn/USDC/fees/3/19?forward=true&hyperCoreDeposit=true',
    },
  },
};
