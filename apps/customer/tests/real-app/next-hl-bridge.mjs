import { randomUUID } from 'node:crypto';
import { createPublicClient, erc20Abi, http, parseEventLogs, TransactionReceiptNotFoundError } from 'viem';
import { HL_TESTNET_WALLET_NODE } from '../../../../tooling/scripts/local-test-venue.mjs';
import { mineBlocks } from './chain-node.mjs';
import { fundOnTestChain, testChain } from './dex.mjs';
import { info } from './exchange-reads.mjs';
import { enoughTestEth, testDollarsBack } from './hl-test-purse.mjs';
import { expect } from './journey.mjs';
import { fromUnits, toUnits } from './stack.mjs';
import { testVenue, venueRecord } from './venue.mjs';
import { signedOnVenue, venueNow } from './venue-door.mjs';

// The way into trading over the exchange's own bridge, as the chain and the exchange tell it: live asked of Arbitrum Sepolia and of
// Hyperliquid's test network themselves, past our services and our adapter. In a pull request the same questions go to the stack's TEST chain
// and to the TEST exchange's own record.
/** External: Hyperliquid's bridge on Arbitrum Sepolia, and the test USDC it takes in (Hyperliquid docs, for-developers/api/bridge2). */
const BRIDGE = '0x08cfc1b6b2dcf36a1480b99353a354aa8ac56f89';
const TAKES = '0x1baabb04529d43a73232b713c0fe471f7c7334d5';
/** External: the bridge keeps this much of every withdrawal over it. */
const BRIDGE_FEE = '1';
/** TEST: for how many days the wallet then holds what the bridge takes in. */
const DAYS_AHEAD = 2n;
/** Both tokens have six decimals. */
const whole = (units) => fromUnits(units * 10n ** 12n);

export async function wayIn(live) {
  const at = live ? { rpcUrl: HL_TESTNET_WALLET_NODE.url, token: TAKES, door: BRIDGE } : await onTestChain();
  const chain = createPublicClient({ transport: http(at.rpcUrl), cacheTime: 0 });
  const holds = async (owner) =>
    whole(await chain.readContract({ address: at.token, abi: erc20Abi, functionName: 'balanceOf', args: [owner] }));
  // Our app's withdrawals pay out in Circle's test USDC, which this bridge doesn't take. Its own withdrawal pays in what it takes.
  const order = async (key, wanted) => {
    const owner = key.address.toLowerCase();
    const short = wanted - toUnits(await holds(owner));
    if (short <= 0n) return;
    await signedOnVenue(await venueNow(), key, {
      kind: 'withdraw',
      asset: 'USDC-PERP',
      amount: fromUnits(short + toUnits(BRIDGE_FEE)),
      destination: owner,
      withdrawalKey: `test-setup:${randomUUID()}`,
    });
  };
  return {
    ...at,
    holds,
    /**
     * TEST setup, once this walk has read everything: what the next days bring in is on its way already. The bridge usually pays within minutes, and on
     * 30 and 31 December 2026 only the day after.
     */
    ahead: async (key, amount) => (live ? order(key, toUnits(amount) * DAYS_AHEAD) : undefined),
    /** What a transaction did, by the chain's own receipt: every coin it moved. Null while the chain doesn't know it. */
    async did(hash) {
      try {
        const { status, from, logs } = await chain.getTransactionReceipt({ hash });
        const moved = parseEventLogs({ abi: erc20Abi, eventName: 'Transfer', logs }).map(({ address, args }) => ({
          token: address.toLowerCase(),
          from: args.from.toLowerCase(),
          to: args.to.toLowerCase(),
          amount: whole(args.value),
        }));
        return { status, from: from.toLowerCase(), moved };
      } catch (error) {
        if (error instanceof TransactionReceiptNotFoundError) return null;
        throw error;
      }
    },
    /** The deposits the exchange itself lists for this wallet, each by the transaction that brought it. */
    async listed(owner, since) {
      if (!live)
        return (await venueRecord(owner, '/deposits')).value
          .filter((one) => one.status === 'credited')
          .map(({ txHash, amount }) => ({ hash: txHash, amount }));
      return (await info({ type: 'userNonFundingLedgerUpdates', user: owner, startTime: since }))
        .filter(({ delta }) => delta.type === 'deposit')
        .map(({ hash, delta }) => ({ hash, amount: fromUnits(toUnits(delta.usdc)) }));
    },
    /** TEST setup: the wallet holds `amount` of what the bridge takes, and ETH for the network's fee. */
    async ready(key, amount) {
      const owner = key.address.toLowerCase();
      if (!live) return void fundOnTestChain(owner, 'venue');
      await enoughTestEth(key);
      // Housekeeping: what this walk proves doesn't depend on it.
      await testDollarsBack(key).catch((error) =>
        console.warn(`test USDC stays on Arbitrum Sepolia: ${error.shortMessage ?? error.message}`),
      );
      if (toUnits(await holds(owner)) >= toUnits(amount)) return;
      await order(key, toUnits(amount));
      await expect
        .poll(async () => toUnits(await holds(owner)) >= toUnits(amount), {
          timeout: 900_000,
          intervals: [15_000],
          message: `the exchange's bridge paid the ${amount} test USDC out that this walk brings in`,
        })
        .toBe(true);
    },
    /** The TEST chain makes no blocks by itself, and a deposit counts after two. */
    blocks: () => (live ? undefined : mineBlocks(2)),
  };
}

async function onTestChain() {
  const { deposit } = (await testVenue('/venue')).body;
  return { rpcUrl: testChain().gateUrl, token: deposit.token.toLowerCase(), door: deposit.address.toLowerCase() };
}
