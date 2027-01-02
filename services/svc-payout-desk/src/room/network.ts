import { createPublicClient, createTestClient, http, parseEther, publicActions, walletActions, type Address } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { TOKEN_ABI } from '../chain/desk.js';
import { CHAIN, type Dollar } from '../chain/network.js';
import { DEPLOYER, deskPlace } from '../chain/place.js';

/** The app's own chain with money that isn't real, where the wallets are that the app gives people. */

const FOR_FEES = parseEther('100');

/** What those dollars call themselves, which is what a wallet signs them under. */
export async function dollarAt(node: string, address: Address): Promise<Dollar> {
  const client = createPublicClient({ chain: CHAIN, transport: http(node, { timeout: 10_000 }) });
  const token = { address, abi: TOKEN_ABI } as const;
  const [name, version] = await Promise.all([
    client.readContract({ ...token, functionName: 'name' }),
    client.readContract({ ...token, functionName: 'version' }),
  ]);
  return { address, domain: { name, version, chainId: CHAIN.id, verifyingContract: address }, refusesAddresses: false };
}

/**
 * Refuses a node that isn't a practice network, whatever its address is. Gives the account that sends what it needs for fees, and puts our contract for
 * these dollars there when nobody has yet. Its address depends on its code alone, so a second server finds the same one. An account made for this one
 * transaction sends it: the numbers of the one that sends payouts are counted in our list, and nothing else may use one.
 */
export async function makeReady(
  node: string,
  { dollar, contract, relayer }: Record<'dollar' | 'contract' | 'relayer', Address>,
): Promise<void> {
  const client = createTestClient({ mode: 'anvil', chain: CHAIN, transport: http(node, { timeout: 10_000 }), pollingInterval: 250 })
    .extend(publicActions)
    .extend(walletActions);
  const version = await createPublicClient({ transport: http(node, { timeout: 10_000 }) }).request({ method: 'web3_clientVersion' });
  if (!/^anvil\//i.test(version)) throw new Error('payout_desk.not_a_practice_network: the node at PAYOUT_DESK_RPC_URL is not Anvil');
  await client.setBalance({ address: relayer, value: FOR_FEES });
  const { address, deployment } = deskPlace(dollar);
  // Another address was named for it. Whoever did has put it there, and the service compares its code.
  if (contract !== address) return;
  const isThere = async () => (await client.getCode({ address })) !== undefined;
  if (await isThere()) return;
  const account = privateKeyToAccount(generatePrivateKey());
  await client.setBalance({ address: account.address, value: FOR_FEES });
  const hash = await client.sendTransaction({ account, to: DEPLOYER, data: deployment });
  await client.waitForTransactionReceipt({ hash, timeout: 60_000 });
  // Two servers that start together both send it, and the second transaction fails.
  if (!(await isThere())) throw new Error('payout_desk.contract_not_made: our contract could not be put on the practice network');
}
