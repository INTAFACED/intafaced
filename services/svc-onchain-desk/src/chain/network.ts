import type { Address, Chain, Hex } from 'viem';
import { sepolia } from 'viem/chains';

/** The only network this service runs on. Any other chain id refuses at boot. */
export const CHAIN: Chain = sepolia;
/** Ethereum calls a block final when 64 slots of 12 seconds stand on it, or more. A node that calls a younger one final does not know. */
export const FINAL_SECONDS = 700n;
export const EXPLORER = 'https://sepolia.etherscan.io';

/**
 * CoW Protocol's contracts on Sepolia, from its published lists (`networks.json` of cowprotocol/composable-cow and
 * cowdao-grants/cow-shed, read 22 December 2026). `codeHash` is what we read at the address that day; the service refuses to start
 * when the code there is another one.
 */
const contract = (address: Address, codeHash: Hex) => ({ address, codeHash }) as const;
export const COW = {
  settlement: contract('0x9008D19f58AAbD9eD0D60971565AA8510560ab41', '0x9fbace363dc778e25fecb202c12981d916faea80c9aab8167aeeedcaed84df53'),
  vaultRelayer: contract(
    '0xC92E8bdf79f0507f65a392b0ab4667716BFE0110',
    '0x500097799c1379a3728ed70b17de4132de2c07f6937b041c361deaade22b6a5e',
  ),
  /** Which conditional orders an account has agreed to. */
  composable: contract('0xfdaFc9d1902f4e0b84f65F49f244b32b31013b74', '0x2fa47c849c7e8da43dc92f56db509bcbb75c8838a10f658dde3f6505942cf1b7'),
  /** Takes each part out of the wallet when it trades. */
  poller: contract('0xd8088f0d57dB91AC6404FB3a9723A890100a6bB3', '0x63d68c85e60be7669bcdd10cebf22318d2dd0a2ab0e98fc6892195b63c64ba0d'),
  /** Makes the order accounts. */
  accounts: contract('0x221c28Ec177CF7da6f837DfD0052Ba8F265Fb4CA', '0xd9debe55cf84182b37756db7ee8642384a811da039562fb93e756ebf1101e735'),
  accountCode: contract('0xF0D400089d5b9fACA64E3422AD6614546587cfFB', '0x3e6be401fb9a27051205a571dca17b393cc7ac7253b000bd6a0254faab2e9fc0'),
  stopOrder: contract('0x412c36e5011CD2517016D243a2dfB37f73A242E7', '0x24990eda8ee0c549b0657b76fbe751455d95343fbb17c93df3ca5bb5179503d3'),
} as const;

export interface Token {
  readonly symbol: string;
  readonly address: Address;
  readonly decimals: number;
  /** Chainlink's dollar feed, 8 decimals. */
  readonly feed: Address;
  readonly maxPriceAge: number;
}

/** What people count in, here. */
export const DOLLARS: Token = {
  symbol: 'USDC',
  address: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
  decimals: 6,
  feed: '0xA2F78ab2355fe2f984D808B5CeE7FD0A93D5270E',
  maxPriceAge: 90_000,
};
/**
 * The tokens this desk trades. All of them take an approval that replaces an earlier one; a token that insists on going through
 * zero first (USDT on Ethereum) needs an extra step before it can be listed.
 */
export const TOKENS: readonly Token[] = [
  DOLLARS,
  {
    symbol: 'WETH',
    address: '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14',
    decimals: 18,
    feed: '0x694AA1769357215DE4FAC081bf1f309aDC325306',
    maxPriceAge: 7_200,
  },
];

export const tokenAt = (address: string): Token | undefined => TOKENS.find((t) => t.address.toLowerCase() === address.toLowerCase());
