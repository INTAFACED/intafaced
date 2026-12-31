import type { ProtectedAccountPlace } from '@intafaced/contracts/protocol-protected-account-procedures';
import { beforeAll, describe, expect, it } from 'vitest';
import { createTestClient, encodeFunctionData, getAddress, http, parseEther, type Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import {
  DEV_CHAIN_ID,
  devChain,
  devChainReachable,
  devChainRequired,
  devRpcUrl,
  devSuiteClients,
  type DevChainClients,
} from '../../scripts/dev-chain.js';
import { loadArtifact } from '../chain/artifacts.js';
import { practiceDollars } from './practice.js';

const rpcUrl = devRpcUrl();
const reachable = await devChainReachable(rpcUrl);
if (!reachable && devChainRequired()) throw new Error(`REQUIRE_EVM_CHAIN=1 but no EVM RPC answered at ${rpcUrl}.`);
const token = loadArtifact('TestToken');
const someWallet = (): Address => privateKeyToAccount(generatePrivateKey()).address;

describe.skipIf(!reachable)('dollars on a practice network of ours', () => {
  let clients: DevChainClients;
  let coin: Address;
  beforeAll(async () => {
    clients = await devSuiteClients(import.meta.url, rpcUrl);
    const { walletClient, publicClient } = clients;
    const args = ['Test dollars', 'TESTUSD', 6];
    const hash = await walletClient.deployContract({ ...token, args, account: walletClient.account!, chain: devChain(rpcUrl) });
    coin = getAddress(String((await publicClient.waitForTransactionReceipt({ hash })).contractAddress));
  }, 30_000);
  const holds = async (wallet: Address): Promise<unknown> =>
    clients.publicClient.readContract({ address: coin, abi: token.abi, functionName: 'balanceOf', args: [wallet] });
  const spends = async (wallet: Address, left = 0n): Promise<void> => {
    // The coin is gone from there, as if they had sent it in.
    const all = BigInt(String(await holds(wallet))) - left;
    const node = createTestClient({ mode: 'anvil', chain: devChain(rpcUrl), transport: http(rpcUrl) });
    await node.setBalance({ address: wallet, value: parseEther('1') });
    await node.impersonateAccount({ address: wallet });
    const data = encodeFunctionData({ abi: token.abi, functionName: 'transfer', args: [clients.deployer, all] });
    const hash = await node.request<{ Method: 'eth_sendTransaction'; Parameters: [object]; ReturnType: `0x${string}` }>({
      method: 'eth_sendTransaction',
      params: [{ from: wallet, to: coin, data }],
    });
    await clients.publicClient.waitForTransactionReceipt({ hash });
  };
  const waits = { slow: 1, recovery: 1, appeal: 1, overrule: 1, silence: 1, notice: 1 };
  const gives = (whose: Record<string, readonly string[]>, more: { chainId?: number; now?: () => number } = {}) =>
    practiceDollars({
      node: rpcUrl,
      places: async (): Promise<readonly ProtectedAccountPlace[]> => [
        {
          state: 'ready',
          chainId: more.chainId ?? DEV_CHAIN_ID,
          keeper: coin,
          waits,
          dollars: [{ token: coin, symbol: 'TESTUSD', decimals: 6 }],
        },
      ],
      walletsOf: async (user) => whose[user] ?? [],
      ...(more.now ? { now: more.now } : {}),
    });

  // Catches: a second press after a lost answer that gives twice, and many presses at once that each give.
  it('fills their wallet up to so much, however often they press', async () => {
    const wallet = someWallet();
    const fill = gives({ ann: [wallet.toLowerCase()] });
    const asked = { chainId: DEV_CHAIN_ID, wallet: wallet.toLowerCase() };
    expect(await Promise.all([fill('ann', asked), fill('ann', asked), fill('ann', asked)])).toEqual(Array(3).fill({ holds: '3000' }));
    expect(await holds(wallet)).toBe(3_000_000_000n);
  });
  // Catches: a full amount on top of what is still there, and presses on a full wallet that use up the day.
  it('adds only what is missing, and a full wallet costs nothing', async () => {
    const wallet = someWallet();
    const fill = gives({ ann: [wallet] });
    const asked = { chainId: DEV_CHAIN_ID, wallet };
    for (let i = 0; i < 8; i += 1) expect(await fill('ann', asked)).toEqual({ holds: '3000' });
    await spends(wallet, 1_234_567_890n);
    expect(await fill('ann', asked)).toEqual({ holds: '3000' });
    expect(await holds(wallet)).toBe(3_000_000_000n);
  });
  // Catches: somebody who fills another person's wallet, or one we know nothing of.
  it('fills no wallet but their own', async () => {
    const [hers, his] = [someWallet(), someWallet()];
    const fill = gives({ ann: [hers], bob: [his] });
    await expect(fill('bob', { chainId: DEV_CHAIN_ID, wallet: hers })).rejects.toThrow('protected_account_not_your_wallet');
    await expect(fill('eve', { chainId: DEV_CHAIN_ID, wallet: hers })).rejects.toThrow('protected_account_not_your_wallet');
    expect(await holds(hers)).toBe(0n);
  });
  // Catches: a wallet that is emptied and filled for as long as somebody likes, and one that is never filled again.
  it('fills it a few times a day', async () => {
    const wallet = someWallet();
    let now = 0;
    const fill = gives({ ann: [wallet] }, { now: () => now });
    for (let i = 0; i < 5; i += 1) {
      expect(await fill('ann', { chainId: DEV_CHAIN_ID, wallet })).toEqual({ holds: '3000' });
      await spends(wallet);
    }
    await expect(fill('ann', { chainId: DEV_CHAIN_ID, wallet })).rejects.toThrow('protected_account_filled_today');
    expect(await holds(wallet)).toBe(0n);
    now = 86_400_001;
    expect(await fill('ann', { chainId: DEV_CHAIN_ID, wallet })).toEqual({ holds: '3000' });
  }, 30_000);
  // Catches: a node of another network than the one that was asked for.
  it('gives nothing on another network', async () => {
    const wallet = someWallet();
    await expect(gives({ ann: [wallet] })('ann', { chainId: 8453, wallet })).rejects.toThrow('protected_account_no_fill');
    await expect(gives({ ann: [wallet] }, { chainId: 84_532 })('ann', { chainId: 84_532, wallet })).rejects.toThrow(
      'protected_account_no_fill',
    );
    expect(await holds(wallet)).toBe(0n);
  });
});
