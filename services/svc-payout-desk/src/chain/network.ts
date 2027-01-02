import type { Address, Chain } from 'viem';
import { baseSepolia } from 'viem/chains';

/** The only network this service runs on. Any other chain id refuses at boot. */
export const CHAIN: Chain = baseSepolia;
export const EXPLORER = 'https://sepolia.basescan.org';
/**
 * Only given to a wallet that does not know this network yet, which then asks it by itself. **This service never asks it by default:** which node
 * it asks is a setting. No other file names a place on the network.
 */
export const PUBLIC_NODE = 'https://sepolia.base.org';

export interface Place {
  readonly name: string;
  readonly rpcUrl: string;
  readonly explorerUrl: string;
  readonly practice: boolean;
}
export const TEST_NETWORK: Place = { name: CHAIN.name, rpcUrl: PUBLIC_NODE, explorerUrl: EXPLORER, practice: false };
/** Our own network on this machine: no wallet and no explorer elsewhere knows it, so the pages show its transactions themselves. */
export const practicePlace = (publicUrl: string): Place => ({
  name: 'Practice',
  rpcUrl: '',
  explorerUrl: `${publicUrl}/practice`,
  practice: true,
});

/** Circle's test USDC on Base Sepolia: https://developers.circle.com/stablecoins/usdc-contract-addresses */
export const TOKEN = '0x036cbd53842c5426634e7929541ec2318f3dcf7e' as const;
export const TOKEN_DECIMALS = 6;
/** The test token calls itself "USDC". Main net USDC signs as "USD Coin", so this is checked against the chain at boot. */
export const TOKEN_DOMAIN = { name: 'USDC', version: '2', chainId: CHAIN.id, verifyingContract: TOKEN } as const;

/** The dollars a desk pays in, and the words its wallets sign them under. Our contract is made for one of them. */
export interface Dollar {
  readonly address: Address;
  readonly domain: { readonly name: string; readonly version: string; readonly chainId: number; readonly verifyingContract: Address };
  /** Whether the token can refuse an address (`isBlacklisted`). The app's own test dollars know no such list. */
  readonly refusesAddresses: boolean;
}
export const CIRCLE: Dollar = { address: TOKEN, domain: TOKEN_DOMAIN, refusesAddresses: true };

/** Our contract on this network, for whoever sets `PAYOUT_DESK_CONTRACT` and for `npm run contract:check`. The service takes only the setting. */
export const ON_THE_NETWORK = '0xF4D7ecC629EAe41247BE56e5EeD72c1f999DB00E' as const;
/** Keccak-256 of its code there, and of what was sent to make it. */
export const FINGERPRINTS = {
  runtime: '0x844709d4cd7f40e2c5303b7b95baa2b5a24bcdf5294fc09d6a7d9829381a8bc4',
  creation: '0x9344ee706ca0116212549006a425ac00a14987622d67d2986ff429c7c6d769ff',
} as const;

/** What fits in one transaction with room to spare: the network takes at most 2^24 gas in one. Measured on Anvil with the real contract. */
export const MOST_PEOPLE = 400;
