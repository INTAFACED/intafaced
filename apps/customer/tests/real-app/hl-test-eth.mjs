import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  encodePacked,
  formatEther,
  formatUnits,
  http,
  parseAbi,
  parseUnits,
} from 'viem';
import { createBundlerClient, toSimple7702SmartAccount } from 'viem/account-abstraction';
import { arbitrumSepolia } from 'viem/chains';
import { HL_TESTNET_WALLET_NODE } from '../../../../tooling/scripts/local-test-venue.mjs';

/**
 * Test ETH for the daily run's wallet, so that its deposit can pay the network's fee on Arbitrum Sepolia with nobody pressing a faucet.
 *
 * A wallet without any ETH can't send a transaction, but this one holds test USDC there: every withdrawal of the run leaves some. So it signs
 * one "user operation" whose fee is taken in that USDC, and in it a little of the USDC is swapped for ETH on the test network's own Uniswap.
 * Then it can pay for itself, and it takes back the permission that let its address act as a contract. One swap lasts for hundreds of deposits.
 *
 * TEST NETWORK ONLY: every address is Arbitrum Sepolia's, and every signature here names that chain, so none of them means anything elsewhere.
 */
const CHAIN = arbitrumSepolia;
/** External: Circle's test USDC there, and Circle's paymaster, which takes a fee in it without an account or a key (developers.circle.com/paymaster). */
const USDC = '0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d';
const PAYMASTER = '0x3BA9A96eE3eFf3A69E2B18886AcF52027EFF8966';
/** External: a bundler anybody may ask without a key, for test networks (docs.pimlico.io, "Public endpoint"). */
const BUNDLER = 'https://public.pimlico.io/v2/421614/rpc';
/** External: Uniswap's own contracts on Arbitrum Sepolia (docs.uniswap.org, "Arbitrum Deployments"), and the pool that holds test ETH. */
const WETH = '0x980B62Da83eFf3D4576C647993b0c1D7faf17c73';
const ROUTER = '0x101F443B4d1b059569D643917553c771E1b9663E';
const QUOTER = '0x2779a0CC1c3e0E44D2542EC3e79e3864Ae93Ef0B';
const POOL_FEE = 3_000;
/** Uniswap's router reads this as itself: the ETH is unwrapped there before it goes on. */
const ROUTER_ITSELF = '0x0000000000000000000000000000000000000002';
const NOBODY = '0x0000000000000000000000000000000000000000';

/** TEST: a deposit costs about 0.000003. Below this it is time for more. */
export const ENOUGH = parseUnits('0.0002', 18);
const SWAPPED = parseUnits('2', 6);
/** The most the paymaster may take for the fee. It takes a few cents. */
const FEE_AT_MOST = parseUnits('1', 6);

const abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function nonces(address) view returns (uint256)',
  'function name() view returns (string)',
  'function version() view returns (string)',
  'function approve(address, uint256) returns (bool)',
  'function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96)) returns (uint256 amountOut, uint160, uint32, uint256)',
  'function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96)) payable returns (uint256)',
  'function unwrapWETH9(uint256 amountMinimum, address recipient) payable',
  'function multicall(bytes[] data) payable returns (bytes[])',
]);

/** Makes sure `owner` (a viem account) holds enough test ETH on Arbitrum Sepolia. The answer: how much it holds. Says what it did, never a key. */
export async function enoughTestEth(owner, { say = console.log, node = HL_TESTNET_WALLET_NODE.url } = {}) {
  const client = createPublicClient({ chain: CHAIN, transport: http(node), cacheTime: 0 });
  if ((await client.getChainId()) !== CHAIN.id) throw new Error('test ETH: the node answers for another network, so nothing is signed');
  const holds = () => client.getBalance({ address: owner.address });
  if ((await holds()) < ENOUGH) await swapped({ client, owner, say });
  await plainAgain({ client, owner, node });
  const has = await holds();
  say(`test ETH on Arbitrum Sepolia: ${owner.address} holds ${formatEther(has)}`);
  return has;
}

async function swapped({ client, owner, say }) {
  const read = (address, functionName, args = []) => client.readContract({ address, abi, functionName, args });
  const dollars = await read(USDC, 'balanceOf', [owner.address]);
  if (dollars < SWAPPED + FEE_AT_MOST)
    throw new Error(
      `test ETH: ${owner.address} holds none on Arbitrum Sepolia and only ${formatUnits(dollars, 6)} of the test USDC that would be swapped for it (${formatUnits(SWAPPED + FEE_AT_MOST, 6)} are needed)`,
    );
  const { result } = await client.simulateContract({
    address: QUOTER,
    abi,
    functionName: 'quoteExactInputSingle',
    args: [{ tokenIn: USDC, tokenOut: WETH, amountIn: SWAPPED, fee: POOL_FEE, sqrtPriceLimitX96: 0n }],
  });
  const least = (result[0] * 95n) / 100n;
  if (least < ENOUGH) throw new Error(`test ETH: ${formatUnits(SWAPPED, 6)} test USDC would bring only ${formatEther(result[0])}`);

  const account = await toSimple7702SmartAccount({ client, owner });
  const bundler = createBundlerClient({
    account,
    client,
    chain: CHAIN,
    transport: http(BUNDLER),
    paymaster: { getPaymasterData: () => paidInUsdc({ owner, read }) },
    userOperation: { estimateFeesPerGas: async ({ bundlerClient }) => feesNow(bundlerClient) },
  });
  const part = (functionName, args) => encodeFunctionData({ abi, functionName, args });
  const hash = await bundler.sendUserOperation({
    // The permission to act as a contract is signed for this chain and this one use of it.
    authorization: await signedFor(client, owner, account.authorization.address),
    calls: [
      { to: USDC, data: part('approve', [ROUTER, SWAPPED]) },
      {
        to: ROUTER,
        data: part('multicall', [
          [
            part('exactInputSingle', [
              {
                tokenIn: USDC,
                tokenOut: WETH,
                fee: POOL_FEE,
                recipient: ROUTER_ITSELF,
                amountIn: SWAPPED,
                amountOutMinimum: least,
                sqrtPriceLimitX96: 0n,
              },
            ]),
            part('unwrapWETH9', [least, owner.address]),
          ],
        ]),
      },
    ],
  });
  const { success, receipt, reason } = await bundler.waitForUserOperationReceipt({ hash, timeout: 120_000 });
  if (!success) throw new Error(`test ETH: the swap failed in ${receipt.transactionHash}: ${reason ?? 'no reason given'}`);
  say(`test ETH: swapped ${formatUnits(SWAPPED, 6)} test USDC in ${receipt.transactionHash}`);
}

const signedFor = (client, owner, address, nonceMore = 0) =>
  client
    .getTransactionCount({ address: owner.address, blockTag: 'pending' })
    .then((nonce) => owner.signAuthorization({ chainId: CHAIN.id, address, nonce: nonce + nonceMore }));

async function feesNow(bundlerClient) {
  const { fast } = await bundlerClient.request({ method: 'pimlico_getUserOperationGasPrice', params: [] });
  return { maxFeePerGas: BigInt(fast.maxFeePerGas), maxPriorityFeePerGas: BigInt(fast.maxPriorityFeePerGas) };
}

/** Lets Circle's paymaster take the fee in test USDC, FEE_AT_MOST and no more, by a signature instead of a transaction (EIP-2612). */
async function paidInUsdc({ owner, read }) {
  const [name, version, nonce] = await Promise.all([read(USDC, 'name'), read(USDC, 'version'), read(USDC, 'nonces', [owner.address])]);
  const signature = await owner.signTypedData({
    domain: { name, version, chainId: CHAIN.id, verifyingContract: USDC },
    types: {
      Permit: [
        { name: 'owner', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'deadline', type: 'uint256' },
      ],
    },
    primaryType: 'Permit',
    // The paymaster takes only one without an end.
    message: { owner: owner.address, spender: PAYMASTER, value: FEE_AT_MOST, nonce, deadline: 2n ** 256n - 1n },
  });
  return {
    paymaster: PAYMASTER,
    paymasterData: encodePacked(['uint8', 'address', 'uint256', 'bytes'], [0, USDC, FEE_AT_MOST, signature]),
    paymasterVerificationGasLimit: 200_000n,
    paymasterPostOpGasLimit: 35_000n,
    isFinal: true,
  };
}

/** The address is a plain wallet again. Also after a run that was cut off in between. */
async function plainAgain({ client, owner, node }) {
  if (!(await client.getCode({ address: owner.address }))) return;
  const wallet = createWalletClient({ account: owner, chain: CHAIN, transport: http(node) });
  const hash = await wallet.sendTransaction({
    to: owner.address,
    // The transaction itself takes the next number, the permission the one after.
    authorizationList: [await signedFor(client, owner, NOBODY, 1)],
  });
  await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
}
