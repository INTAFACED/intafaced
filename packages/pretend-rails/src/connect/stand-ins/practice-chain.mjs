/** The same four things as `madeUpChain` in `chain.mjs`, on a practice network on this computer: a guest's wallet really pays there, and really gets it back.
 * The network gives the coins for the fees. The key of each address follows from `secret` and from the payment, so a partner that starts again can still send
 * everything back, and no key is written down. Without a `secret` they end with this process. */
import { createHmac, randomBytes } from 'node:crypto';
import { createPublicClient, createTestClient, createWalletClient, defineChain, http, parseAbi, parseEther } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { onlyHere } from '../line.mjs';

const TOKEN = parseAbi([
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'function transfer(address to, uint256 value) returns (bool)',
]);
/** Networks whose money is worth nothing. */
const PRACTICE = [84_532, 31_337];

export async function practiceChain({ node, token, secret = randomBytes(32) }) {
  const transport = http(onlyHere(node));
  const asks = createPublicClient({ transport });
  const id = await asks.getChainId();
  // Also a program on this computer could pass questions on to a real network. Only Anvil says this, and only Anvil gives away coins for fees.
  const is = await asks.request({ method: 'web3_clientVersion' });
  if (!PRACTICE.includes(id) || !/^anvil\//i.test(is)) throw new Error('This partner stands only on a practice network of this computer');
  const chain = defineChain({
    id,
    name: 'Practice',
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    rpcUrls: { default: { http: [node] } },
  });
  const read = createPublicClient({ chain, transport, cacheTime: 0 });
  const network = createTestClient({ chain, transport, mode: 'anvil' });
  const accountOf = (ref) =>
    privateKeyToAccount(`0x${createHmac('sha256', secret).update(`pretend partner/one payment/${ref}`).digest('hex')}`);
  const times = new Map();
  const timeOf = async (blockNumber) => {
    if (!times.has(blockNumber)) times.set(blockNumber, Number((await read.getBlock({ blockNumber })).timestamp) * 1000);
    return times.get(blockNumber);
  };
  const transfers = (args, fromBlock, toBlock) =>
    read.getContractEvents({ address: token, abi: TOKEN, eventName: 'Transfer', args, strict: true, fromBlock, toBlock });
  return {
    chainId: id,
    token: token.toLowerCase(),
    address: async (ref) => ({ to: accountOf(ref).address.toLowerCase(), since: Number(await read.getBlockNumber()) }),
    async came(to, since) {
      const last = await read.getBlockNumber();
      if (last < BigInt(since)) return { all: [], next: since };
      const logs = await transfers({ to }, BigInt(since), last);
      const all = logs.map(async ({ transactionHash, blockNumber, args }) => ({
        ...{ tx: transactionHash, from: args.from.toLowerCase(), units: args.value, at: await timeOf(blockNumber) },
      }));
      return { all: await Promise.all(all), next: Number(last) + 1 };
    },
    /** `nth`: this address sends nothing but these, so its network number is their count. The network takes each number once: sent again after a lost answer
     * or a restart, it is found and not repeated. */
    async sends({ ref, from, to, units, nth, since }) {
      const account = accountOf(ref);
      if (account.address.toLowerCase() !== from) throw new Error('That address isn’t this partner’s');
      if ((await read.getTransactionCount({ address: from })) > nth) {
        const gone = (await transfers({ from }, BigInt(since), 'latest'))[nth];
        if (gone?.args.to.toLowerCase() !== to || gone.args.value !== units) throw new Error('Another transfer has gone under this number');
        return gone.transactionHash;
      }
      await network.setBalance({ address: from, value: parseEther('1') });
      const hash = await createWalletClient({ account, chain, transport }).writeContract({
        ...{ address: token, abi: TOKEN, functionName: 'transfer', args: [to, units], nonce: nth },
      });
      const { status } = await read.waitForTransactionReceipt({ hash, pollingInterval: 50 });
      if (status !== 'success') throw new Error('The network refused to send the dollars back');
      return hash;
    },
  };
}
