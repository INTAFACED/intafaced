/** The same four things as `madeUpChain` in `chain.mjs`, on a practice network on this computer: a guest's wallet really pays there, and really gets it back.
 * The network gives the coins for the fees, so the keys of these addresses are made here and end with this process. */
import { createPublicClient, createTestClient, createWalletClient, defineChain, http, parseAbi, parseEther } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { onlyHere } from '../line.mjs';

const TOKEN = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'function transfer(address to, uint256 value) returns (bool)',
]);

export async function practiceChain({ node, token }) {
  const transport = http(onlyHere(node));
  const id = await createPublicClient({ transport }).getChainId();
  const chain = defineChain({
    id,
    name: 'Practice',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [node] } },
  });
  const read = createPublicClient({ chain, transport, cacheTime: 0 });
  const network = createTestClient({ chain, transport, mode: 'anvil' });
  /** The key of each address that was given, and the block before which nothing can have come there. */
  const given = new Map();
  const times = new Map();
  const timeOf = async (blockNumber) => {
    if (!times.has(blockNumber)) times.set(blockNumber, Number((await read.getBlock({ blockNumber })).timestamp) * 1000);
    return times.get(blockNumber);
  };
  return {
    chainId: id,
    token: token.toLowerCase(),
    async address() {
      const account = privateKeyToAccount(generatePrivateKey());
      const to = account.address.toLowerCase();
      given.set(to, { account, since: await read.getBlockNumber() });
      return to;
    },
    async came(to) {
      const logs = await read.getContractEvents({
        ...{ address: token, abi: TOKEN, eventName: 'Transfer', args: { to }, strict: true },
        fromBlock: given.get(to).since,
      });
      const all = logs.map(async ({ transactionHash, blockNumber, args }) => ({
        ...{ tx: transactionHash, from: args.from.toLowerCase(), units: args.value, at: await timeOf(blockNumber) },
      }));
      return Promise.all(all);
    },
    async sends({ from, to, units }) {
      const { account } = given.get(from);
      await network.setBalance({ address: account.address, value: parseEther('1') });
      const hash = await createWalletClient({ account, chain, transport }).writeContract({
        ...{ address: token, abi: TOKEN, functionName: 'transfer', args: [to, units] },
      });
      const { status } = await read.waitForTransactionReceipt({ hash, pollingInterval: 50 });
      if (status !== 'success') throw new Error('The network refused to send the dollars back');
      return hash;
    },
  };
}
