import { parseAmount } from '@intafaced/ledger-client';
import fc from 'fast-check';
import type { Hex } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { MemoryBroadcastStore } from './broadcast-store.js';
import { TestnetDepositAddresses } from './deposit-source.js';
import { parseEvmAssets } from './evm-assets.js';
import { EvmLiveChain } from './evm-chain.js';
import { TestnetSigner } from './evm-signer.js';
import { CryptoNativeAdapter, RailOutcomeUnknownError } from './crypto-native.js';

/*
 * A crypto payout's reconcile read, as a property (the defect class chain-settlement-reorg): whatever the node says
 * about a journalled payout hash, CryptoNativeAdapter.queryPayout answers `sent` only when a successful receipt sits
 * at the rail's depth or deeper. The reconciler settles the hold and marks the settlement paid out on `sent`, so a
 * shallower success must read `unknown` (the hold stays): a reorg can still put it back in the pool, where the same
 * signed bytes may mine again and revert. The rules it holds, for any mined block, chain tip and rail depth:
 *   - a successful receipt at depth >= the rail's depth reads sent, with the journalled hash; below it, unknown;
 *   - a reverted receipt reads reverted at its own depth, final only at the rail's depth, never sent;
 *   - no receipt yet, or a node that cannot read it, reads unknown.
 */

const MNEMONIC = 'test test test test test test test test test test test junk';
const HOT_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80' as const;
const TX = `0x${'cd'.repeat(32)}` as Hex;
const DEST = privateKeyToAccount(HOT_KEY).address;
const DEPOSITS = TestnetDepositAddresses.fromFixturePhrase(MNEMONIC);
const SIGNER = TestnetSigner.fromFixtureKey(HOT_KEY);

type Receipt = 'success' | 'reverted' | 'none' | 'rpc-down';

interface Case {
  /** What the payer's own receipt wait saw before it journalled the hash and stopped. */
  readonly payerSaw: 'success' | 'reverted';
  /** What the node answers when the reconciler reads the receipt later (a reorg can change it). */
  readonly receipt: Receipt;
  readonly minedAt: number;
  /** Blocks on top of the mined one: the receipt's depth is ahead + 1. */
  readonly ahead: number;
  readonly railDepth: number;
}

const cases: fc.Arbitrary<Case> = fc.integer({ min: 1, max: 64 }).chain((railDepth) =>
  fc.record({
    payerSaw: fc.constantFrom('success' as const, 'reverted' as const),
    receipt: fc.constantFrom<Receipt>('success', 'reverted', 'none', 'rpc-down'),
    minedAt: fc.integer({ min: 1, max: 1_000_000 }),
    // Mostly a block or two either side of the rail's depth, where a wrong or off-by-one guard shows; sometimes anywhere.
    ahead: fc.oneof(
      { weight: 3, arbitrary: fc.integer({ min: -2, max: 1 }).map((k) => Math.max(0, railDepth - 1 + k)) },
      { weight: 1, arbitrary: fc.integer({ min: 0, max: 80 }) },
    ),
    railDepth: fc.constant(railDepth),
  }),
);

async function reconcileRead(c: Case): Promise<unknown> {
  const port = new EvmLiveChain({
    rpcUrl: 'http://127.0.0.1:9',
    chainId: 31337,
    deposits: DEPOSITS,
    signer: SIGNER,
    assets: parseEvmAssets('ETH:native'),
    broadcasts: new MemoryBroadcastStore(),
    minConfirmations: c.railDepth,
    requestTimeoutMs: 500,
  });
  const publicClient = Reflect.get(port, 'public') as {
    sendRawTransaction: (args: { serializedTransaction: Hex }) => Promise<Hex>;
    waitForTransactionReceipt: (args: { hash: Hex; confirmations?: number }) => Promise<{ status: string }>;
    getTransactionReceipt: (args: { hash: Hex }) => Promise<object | null>;
    getBlockNumber: () => Promise<bigint>;
  };
  const wallet = Reflect.get(port, 'wallet') as {
    prepareTransactionRequest: (args: object) => Promise<Record<string, unknown>>;
    signTransaction: (args: object) => Promise<Hex>;
  };
  wallet.prepareTransactionRequest = async () => ({});
  wallet.signTransaction = async () => '0x02' as Hex;
  publicClient.sendRawTransaction = async () => TX;
  publicClient.waitForTransactionReceipt = async () => ({ status: c.payerSaw });
  publicClient.getTransactionReceipt = async ({ hash }) => {
    if (c.receipt === 'rpc-down') throw new Error('rpc down');
    if (c.receipt === 'none' || hash !== TX) return null;
    return { status: c.receipt, blockNumber: BigInt(c.minedAt) };
  };
  publicClient.getBlockNumber = async () => BigInt(c.minedAt + c.ahead);

  const adapter = new CryptoNativeAdapter({ chain: port, secret: 'test-secret', minConfirmations: c.railDepth, toleranceSeconds: 300 });
  const instruction = {
    settlementId: `s-${c.minedAt}:0`,
    merchantId: 'm-1',
    amount: parseAmount('1'),
    assetId: 'ETH',
    window: '2026-11-23',
    destination: { kind: 'crypto', ref: DEST },
  };
  if (c.payerSaw === 'success') await adapter.payout(instruction);
  else await expect(adapter.payout(instruction)).rejects.toBeInstanceOf(RailOutcomeUnknownError);
  return adapter.queryPayout(adapter.payoutIdempotencyKey(instruction));
}

function expected(c: Case): unknown {
  const depth = c.ahead + 1;
  if (c.receipt === 'none' || c.receipt === 'rpc-down') return { status: 'unknown' };
  if (c.receipt === 'reverted') return { status: 'reverted', railRef: TX, depth, final: depth >= c.railDepth };
  return depth >= c.railDepth ? { status: 'sent', railRef: TX, amount: null, assetId: null } : { status: 'unknown' };
}

describe('CryptoNativeAdapter.queryPayout, for any receipt, depth and rail depth', () => {
  // Catches: a reconcile read that answers sent for a mined success below the rail's depth (the payer waits for that
  // depth, the reconcile read forgets to), so the reconciler settles a payout a reorg can still revert and the
  // settlement reads paid out with nothing moved. Types pass (both answers are valid statuses) and the example cases
  // pin a single depth pair, so a guard comparing against the wrong depth or with an off-by-one slips past them.
  it('reads sent only for a success at the rail depth or deeper, reverted at its own depth, and unknown otherwise', async () => {
    await fc.assert(
      fc.asyncProperty(cases, async (c) => {
        expect(await reconcileRead(c)).toEqual(expected(c));
      }),
      { includeErrorInReport: true },
    );
  });
});
