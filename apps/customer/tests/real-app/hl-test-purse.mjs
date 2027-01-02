import {
  concat,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  encodePacked,
  formatEther,
  formatUnits,
  http,
  pad,
  parseAbi,
  parseSignature,
  parseUnits,
  stringToHex,
  toHex,
  withRetry,
} from 'viem';
import { generatePrivateKey } from 'viem/accounts';
import { createBundlerClient, toSimple7702SmartAccount } from 'viem/account-abstraction';
import { arbitrumSepolia } from 'viem/chains';
import { HL_TESTNET_WALLET_NODE } from '../../../../tooling/scripts/local-test-venue.mjs';

/**
 * What the daily run's wallet needs on Arbitrum Sepolia: test ETH first, and at the end of this file the way back for what was paid out to it.
 *
 * Test ETH, so that its deposit can pay the network's fee on Arbitrum Sepolia with nobody pressing a faucet.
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

/** TEST: a deposit costs about 0.000001. Below this it is time for more. */
export const ENOUGH = parseUnits('0.0002', 18);
const SWAPPED = parseUnits('2', 6);
/** The most the paymaster may take for the fee, and Circle for the way back. They take a few cents. */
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
  'function transferWithAuthorization(address from, address to, uint256 value, uint256 validAfter, uint256 validBefore, bytes32 nonce, uint8 v, bytes32 r, bytes32 s)',
  'function multicall(bytes[] data) payable returns (bytes[])',
  'function depositForBurnWithHook(uint256 amount, uint32 destinationDomain, bytes32 mintRecipient, address burnToken, bytes32 destinationCaller, uint256 maxFee, uint32 minFinalityThreshold, bytes hookData)',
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
  await shown(client, receipt.transactionHash);
}

/**
 * The free node is many machines, and one that is a moment behind still tells what was before (2 January: the old amount, and a plain address that
 * wasn't one). So what comes next waits until ten answers in a row know the block of `hash`.
 */
async function shown(client, hash) {
  const { status, blockNumber } = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
  const known = async () => {
    for (let n = 0; n < 10; n += 1)
      if ((await client.getBlockNumber({ cacheTime: 0 })) < blockNumber) throw new Error(`the node doesn't know ${hash} everywhere yet`);
  };
  await withRetry(known, { retryCount: 60, delay: 1_000 });
  return status;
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
  if ((await shown(client, hash)) !== 'success') throw new Error(`${owner.address} isn't a plain wallet again: ${hash} failed`);
}

/** External: Hyperliquid's test network takes this route only for an address that exists on its real one too, or the money is gone. This one does: it is the account that refills the wallet (.github/workflows/hl-testnet-send.yml). */
export const REFILLS = '0x47e03ee499ba8efff97d8e6459ae2c64e8b28dc6';
/** External: Circle's CCTP on its test networks, and its forwarder to Hyperliquid (developers.circle.com/cctp/references/hypercore-contract-addresses). */
const MESSENGER = '0x8fe6b999dc680ccfdd5bf7eb0974218be2542daa';
const FORWARDER = pad('0x02e39ecb8368b41bf68ff99ff351ac9864e5e2a2', { size: 32 });
const HYPERLIQUID = 19;
const CIRCLE_FEES = `https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/3/${HYPERLIQUID}?forward=true&hyperCoreDeposit=true`;
const FAST = 1_000;
const SPOT = 0xffff_ffff;
/** TEST: what stays for the next swap, and from where on it is worth a fee to send the rest. */
const STAYS = SWAPPED + FEE_AT_MOST;
const WORTH_SENDING = parseUnits('10', 6);

/**
 * The test USDC that the run's withdrawals paid out goes back to the account that refills the wallet. Otherwise each day's deposit would take
 * five out of trading for good, because the exchange's own bridge doesn't take that coin. Needs test ETH. The answer: how much went.
 */
export async function testDollarsBack(owner, { say = console.log, node = HL_TESTNET_WALLET_NODE.url } = {}) {
  const client = createPublicClient({ chain: CHAIN, transport: http(node), cacheTime: 0 });
  const wallet = createWalletClient({ account: owner, chain: CHAIN, transport: http(node) });
  const spare = (await client.readContract({ address: USDC, abi, functionName: 'balanceOf', args: [owner.address] })) - STAYS;
  if (spare < WORTH_SENDING) return 0n;
  const answer = await fetch(CIRCLE_FEES, { signal: AbortSignal.timeout(20_000) });
  if (!answer.ok) throw new Error(`Circle's test fees: HTTP ${answer.status}`);
  const fee = (await answer.json()).find((one) => one.finalityThreshold === FAST);
  if (!fee || fee.minimumFee !== 0) throw new Error('Circle asks for another fee than this step knows');
  if (BigInt(fee.forwardFee.med) > FEE_AT_MOST)
    throw new Error(`Circle asks ${formatUnits(BigInt(fee.forwardFee.med), 6)} for the way back`);
  const mined = async (hash) => {
    const { status } = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
    if (status !== 'success') throw new Error(`test USDC back: ${hash} failed`);
  };
  await mined(await wallet.writeContract({ address: USDC, abi, functionName: 'approve', args: [MESSENGER, spare] }));
  const forward = concat([
    stringToHex('cctp-forward', { size: 24 }),
    toHex(0, { size: 4 }),
    toHex(24, { size: 4 }),
    REFILLS,
    toHex(SPOT, { size: 4 }),
  ]);
  const hash = await wallet.writeContract({
    address: MESSENGER,
    abi,
    functionName: 'depositForBurnWithHook',
    args: [spare, HYPERLIQUID, FORWARDER, USDC, FORWARDER, BigInt(fee.forwardFee.med), FAST, forward],
  });
  await mined(hash);
  say(`test USDC back to ${REFILLS}, which refills this wallet: ${formatUnits(spare, 6)} in ${hash}`);
  return spare;
}

/** External: what Hyperliquid's test network wrote down for an account, and the account there that credits what came over Circle. */
const LEDGER = 'https://api.hyperliquid-testnet.xyz/info';
const CREDITS = '0x2000000000000000000000000000000000000000';

/** What came over Circle in the last day, each entry by the exchange's own hash and number. */
async function creditsOf(user) {
  const answer = await fetch(LEDGER, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'userNonFundingLedgerUpdates', user, startTime: Date.now() - 86_400_000 }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!answer.ok) throw new Error(`what the exchange credited isn't known: HTTP ${answer.status}`);
  return (await answer.json())
    .filter(({ delta }) => delta.type === 'spotTransfer' && delta.user === CREDITS && delta.token === 'USDC')
    .map(({ hash, delta }) => ({ id: `${hash}:${delta.nonce}`, amount: delta.amount }));
}

/** Throws before anything is signed: another network, a transaction of this address still under way, no plain wallet, or too little test ETH for a fee. */
async function nothingUnsure({ address }, node, { least = ENOUGH, lent = false } = {}) {
  const client = createPublicClient({ chain: CHAIN, transport: http(node), cacheTime: 0 });
  if ((await client.getChainId()) !== CHAIN.id) throw new Error('the node answers for another network, so nothing is signed');
  const [done, all, ether, code] = await Promise.all([
    client.getTransactionCount({ address, blockTag: 'latest' }),
    client.getTransactionCount({ address, blockTag: 'pending' }),
    client.getBalance({ address }),
    client.getCode({ address }),
  ]);
  if (all !== done) throw new Error(`a transaction of ${address} is still under way, so nothing is signed`);
  // `lent`: the permission `swapped` gives may still be there after a run that was cut off, and is about to be taken back.
  if (code && !(lent && code.startsWith('0xef0100'))) throw new Error(`${address} isn't a plain wallet now, so nothing is signed`);
  if (ether < least) throw new Error(`${address} holds ${formatEther(ether)} test ETH, too little for the fee, so nothing is signed`);
  return { client, ether, code };
}

/**
 * By hand, before the way back (hl-venue-daily.yml, only_return): a wallet that runs short of test ETH swaps for it once, as it does before its deposit,
 * out of what stays for that, and one that an earlier swap left as a contract becomes a plain wallet again. Nothing is signed while a transaction of this address is still under way. Without an answer it ends with an error.
 */
export async function feesForTheWayBack(owner, { node = HL_TESTNET_WALLET_NODE.url, refill = enoughTestEth, ...more } = {}) {
  const { ether, code } = await nothingUnsure(owner, node, { least: 0n, lent: true });
  if (ether < ENOUGH || code) await refill(owner, { ...more, node });
}

/**
 * The same way back alone, by hand (hl-venue-daily.yml, only_return): no walk, no trade, and no swap for test ETH here. It signs nothing while a
 * transaction of this address is still under way, or without test ETH for the fee. Everything goes once. Without an answer it ends with an error
 * and sends nothing again, and it is done only when the exchange lists one new credit. The answer: how much went.
 */
export async function testDollarsBackAlone(
  owner,
  { say = console.log, node = HL_TESTNET_WALLET_NODE.url, looks = 60, every = 10_000 } = {},
) {
  await nothingUnsure(owner, node);
  // What the exchange lists already is no answer to this payment. Unread, nothing is signed.
  const known = new Set((await creditsOf(REFILLS)).map(({ id }) => id));
  const sent = await testDollarsBack(owner, { say, node });
  if (sent === 0n) {
    say(`nothing went back: less than ${formatUnits(WORTH_SENDING, 6)} test USDC lie there beside what stays`);
    return 0n;
  }
  const credited = async () => {
    const fresh = (await creditsOf(REFILLS)).filter(
      ({ id, amount }) => !known.has(id) && parseUnits(amount, 6) <= sent && parseUnits(amount, 6) >= sent - FEE_AT_MOST,
    );
    if (fresh.length !== 1)
      throw new Error(fresh.length === 0 ? 'the exchange lists no new credit yet' : 'the exchange lists more than one');
    return fresh[0];
  };
  // Only this reading is tried again. The money went once.
  const { id, amount } = await withRetry(credited, { retryCount: looks, delay: every }).catch((error) => {
    throw new Error(
      `${formatUnits(sent, 6)} test USDC went, and their credit isn't seen: ${error.message}. Look before anything is sent again`,
    );
  });
  say(`the exchange credited ${amount} of ${formatUnits(sent, 6)} test USDC to ${REFILLS}, its entry ${id}`);
  return sent;
}

/**
 * By hand: what the walks paid to "somebody else" comes to `owner`, which pays the fee. `from` signs for exactly this much, to this one address and for
 * ten minutes, so an answer that gets lost can't be paid twice: the coin takes each signature once. The answer: how much came.
 */
export async function fetched(from, owner, { say = console.log, node = HL_TESTNET_WALLET_NODE.url } = {}) {
  const { client } = await nothingUnsure(owner, node);
  const read = (functionName, args = []) => client.readContract({ address: USDC, abi, functionName, args });
  const value = await read('balanceOf', [from.address]);
  if (value < parseUnits('1', 6)) return 0n;
  const [name, version] = await Promise.all([read('name'), read('version')]);
  const message = {
    from: from.address,
    to: owner.address,
    value,
    validAfter: 0n,
    validBefore: BigInt(Math.floor(Date.now() / 1000) + 600),
    nonce: generatePrivateKey(),
  };
  const signature = await from.signTypedData({
    domain: { name, version, chainId: CHAIN.id, verifyingContract: USDC },
    types: {
      TransferWithAuthorization: [
        { name: 'from', type: 'address' },
        { name: 'to', type: 'address' },
        { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'validBefore', type: 'uint256' },
        { name: 'nonce', type: 'bytes32' },
      ],
    },
    primaryType: 'TransferWithAuthorization',
    message,
  });
  const { r, s, v } = parseSignature(signature);
  const hash = await createWalletClient({ account: owner, chain: CHAIN, transport: http(node) }).writeContract({
    address: USDC,
    abi,
    functionName: 'transferWithAuthorization',
    args: [message.from, message.to, value, message.validAfter, message.validBefore, message.nonce, Number(v), r, s],
  });
  const { status } = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (status !== 'success') throw new Error(`test USDC from somebody else: ${hash} failed`);
  say(`test USDC from ${from.address}: ${formatUnits(value, 6)} in ${hash}`);
  return value;
}

/** TEST: this much test ETH stays for the fees of some hundred deposits and ways back. */
const ETHER_STAYS = parseUnits('0.0003', 18);
/** TEST: less than this isn't worth a transaction. */
const WORTH_SWAPPING = parseUnits('0.0005', 18);

/**
 * By hand (hl-venue-daily.yml, only_gather): test ETH that no fee will need becomes test USDC, on the same Uniswap of the test network that `swapped`
 * uses the other way round. Once, with the guards of `testDollarsBackAlone`. The answer: how much USDC came, by what the wallet holds afterwards.
 */
export async function spareEtherSold(owner, { say = console.log, node = HL_TESTNET_WALLET_NODE.url } = {}) {
  const { client, ether } = await nothingUnsure(owner, node);
  const amountIn = ether - ETHER_STAYS;
  if (amountIn < WORTH_SWAPPING) {
    say(`test ETH: ${formatEther(ether)}, nothing to spare`);
    return 0n;
  }
  const holds = () => client.readContract({ address: USDC, abi, functionName: 'balanceOf', args: [owner.address] });
  const before = await holds();
  const { result } = await client.simulateContract({
    address: QUOTER,
    abi,
    functionName: 'quoteExactInputSingle',
    args: [{ tokenIn: WETH, tokenOut: USDC, amountIn, fee: POOL_FEE, sqrtPriceLimitX96: 0n }],
  });
  const least = (result[0] * 95n) / 100n;
  const wallet = createWalletClient({ account: owner, chain: CHAIN, transport: http(node) });
  const hash = await wallet.writeContract({
    address: ROUTER,
    abi,
    functionName: 'exactInputSingle',
    // The router turns the ETH that comes along into WETH itself.
    value: amountIn,
    args: [
      {
        tokenIn: WETH,
        tokenOut: USDC,
        fee: POOL_FEE,
        recipient: owner.address,
        amountIn,
        amountOutMinimum: least,
        sqrtPriceLimitX96: 0n,
      },
    ],
  });
  const { status, blockNumber } = await client.waitForTransactionReceipt({ hash, timeout: 120_000 });
  if (status !== 'success') throw new Error(`test ETH: the swap ${hash} failed`);
  const came = (await client.readContract({ address: USDC, abi, functionName: 'balanceOf', args: [owner.address], blockNumber })) - before;
  if (came < least)
    throw new Error(`test ETH: ${hash} brought ${formatUnits(came, 6)} test USDC, less than the ${formatUnits(least, 6)} it had to`);
  say(`test ETH: ${formatEther(amountIn)} brought ${formatUnits(came, 6)} test USDC in ${hash}`);
  return came;
}
