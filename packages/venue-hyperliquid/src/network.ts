import type { UserVenueWithdrawalNetwork } from '@intafaced/venue-contracts';
import { HL_TESTNET_API_URL, HL_TESTNET_SIGNING, type HlMainnetSigning, type HlSigning, type HlTestnetSigning } from './signing.js';

/** A network that USDC leaves to, or comes from, over Circle's CCTP. */
export interface CircleChain extends UserVenueWithdrawalNetwork {
  /** External: Circle's own number for the network (developers.circle.com/cctp/concepts/supported-chains-and-domains). */
  readonly domain: number;
  readonly rpcUrl: string;
  /** External: how many blocks the network's public RPC answers in one `eth_getLogs`. */
  readonly logRange: number;
}

/** Circle's contracts around one Hyperliquid network. External: developers.circle.com/cctp/references/hypercore-contract-addresses. */
export interface CircleContracts {
  readonly hyperEvmRpcUrl: string;
  readonly coreDepositWallet: string;
  /** External: Circle's CCTP V2 contracts have one address on every test network, and one on every real one. */
  readonly messageTransmitter: string;
  readonly tokenMessenger: string;
  readonly chains: readonly CircleChain[];
  /** The way in: from which network, in which coin, and through which two contracts. */
  readonly deposit: {
    readonly chainId: number;
    readonly network: string;
    readonly token: string;
    /** External: Circle's CctpExtension, on Arbitrum alone. */
    readonly extension: string;
    /** External: Circle's CctpForwarder on HyperEVM, which pays into the trading account. */
    readonly forwarder: string;
    /** External: what Circle takes now, in millionths of a dollar. */
    readonly feesUrl: string;
  };
}

/**
 * Everything that differs between Hyperliquid's two networks, in one value. The adapter gets it once, when it starts, and takes each
 * host, chain, token and signing word from it, so that parts of two networks can't meet in one request.
 */
interface HlNetworkOf<S extends HlSigning, Id extends string, Proof extends 'partner-sandbox' | 'live'> {
  readonly signing: S;
  readonly venueId: Id;
  readonly proofLevel: Proof;
  readonly apiUrl: string;
  /** The chain the person's wallet is on when it signs an approval or a withdrawal. */
  readonly walletChainId: number;
  /** What Hyperliquid's own bridge pays out. */
  readonly bridgePays: UserVenueWithdrawalNetwork;
  readonly circle: CircleContracts;
}

export type HlTestnet = HlNetworkOf<HlTestnetSigning, 'hyperliquid-testnet', 'partner-sandbox'>;
/** The real exchange. No value of it lies in this package's ordinary code: whoever starts it brings it, with the lock. */
export type HlMainnet = HlNetworkOf<HlMainnetSigning, 'hyperliquid', 'live'>;
export type HlNetwork = HlTestnet | HlMainnet;

export const HL_TESTNET: HlTestnet = {
  signing: HL_TESTNET_SIGNING,
  venueId: 'hyperliquid-testnet',
  proofLevel: 'partner-sandbox',
  apiUrl: HL_TESTNET_API_URL,
  walletChainId: 421_614,
  bridgePays: {
    chainId: 421_614,
    network: 'Arbitrum Sepolia',
    token: '0x1baabb04529d43a73232b713c0fe471f7c7334d5',
    tokenDecimals: 6,
  },
  circle: {
    hyperEvmRpcUrl: 'https://rpc.hyperliquid-testnet.xyz/evm',
    coreDepositWallet: '0x0b80659a4076e9e93c7dbe0f10675a16a3e5c206',
    messageTransmitter: '0xe737e5cebeeba77efe34d4aa090756590b1ce275',
    tokenMessenger: '0x8fe6b999dc680ccfdd5bf7eb0974218be2542daa',
    chains: [
      {
        chainId: 421_614,
        network: 'Arbitrum Sepolia',
        token: '0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d',
        tokenDecimals: 6,
        domain: 3,
        rpcUrl: 'https://sepolia-rollup.arbitrum.io/rpc',
        logRange: 400_000,
      },
      {
        chainId: 84_532,
        network: 'Base Sepolia',
        token: '0x036cbd53842c5426634e7929541ec2318f3dcf7e',
        tokenDecimals: 6,
        domain: 6,
        rpcUrl: 'https://sepolia.base.org',
        logRange: 200,
      },
    ],
    deposit: {
      chainId: 421_614,
      network: 'Arbitrum Sepolia',
      token: '0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d',
      extension: '0x8e4e3d0e95c1bec4f3ec7f69aa48473e0ab6eb8d',
      forwarder: '0x02e39ecb8368b41bf68ff99ff351ac9864e5e2a2',
      feesUrl: 'https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/3/19?forward=true&hyperCoreDeposit=true',
    },
  },
};
