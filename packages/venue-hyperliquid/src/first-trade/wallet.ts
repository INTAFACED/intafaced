import { createPublicClient, erc20Abi, http } from 'viem';
import type { PreparedVenueAction } from '@intafaced/venue-contracts';
import type { CircleCall, circlePermission } from '../circle-deposit.js';

export type CirclePermission = ReturnType<typeof circlePermission>;

/** The wallet whose money it is. It signs what leaves the account or lets somebody in; the orders are signed by a key that lasts an hour. */
export interface OwnerWallet {
  readonly address: string;
  signAction(prepared: PreparedVenueAction, words: string): Promise<string>;
  signPermission(permission: CirclePermission, words: string): Promise<string>;
  /** Sends one transaction and answers its hash. */
  send(call: CircleCall, chainId: number, words: string): Promise<string>;
}

export interface Chain {
  /** What `owner` holds of this coin, in its smallest units. */
  holds(token: string, owner: string): Promise<bigint>;
  /** Whether the transaction went through. Waits until it is in a block. */
  mined(hash: string): Promise<boolean>;
}

const hexOf = (text: string): `0x${string}` => `0x${text.replace(/^0x/, '')}`;

export async function chainAt(rpcUrl: string, chainId: number): Promise<Chain> {
  const client = createPublicClient({ transport: http(rpcUrl), cacheTime: 0 });
  const answers = await client.getChainId();
  if (answers !== chainId) throw new Error(`the node answers for network ${answers}, not ${chainId}`);
  return {
    holds: (token, owner) => client.readContract({ address: hexOf(token), abi: erc20Abi, functionName: 'balanceOf', args: [hexOf(owner)] }),
    mined: async (hash) => (await client.waitForTransactionReceipt({ hash: hexOf(hash), timeout: 180_000 })).status === 'success',
  };
}
