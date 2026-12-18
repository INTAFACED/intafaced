import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { testPostgres } from '@intafaced/db/test-postgres';
import { createTestDatabase, type TestDatabase } from '@intafaced/db';
import { parseAmount } from '@intafaced/ledger-client';
import { padHex, parseEther, toHex, type Address, type Hex } from 'viem';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { MemoryBroadcastStore } from './broadcast-store.js';
import { CryptoNativeAdapter } from './crypto-native.js';
import { TestnetDepositAddresses } from './deposit-source.js';
import { ERC20_TRANSFER_TOPIC, parseEvmAssets } from './evm-assets.js';
import { EvmLiveChain } from './evm-chain.js';
import { PostgresInboundTransferStore } from './inbound-transfer-store.js';
import { restoreOpenDepositWatches } from './watch-restore.js';

const here = dirname(fileURLToPath(import.meta.url));
const drizzle = join(here, '..', '..', 'drizzle');
const migrations = readdirSync(drizzle)
  .filter((f) => f.endsWith('.sql') && !f.endsWith('.down.sql'))
  .sort()
  .map((f) => readFileSync(join(drizzle, f), 'utf8'));

const PAYER: Address = '0x0000000000000000000000000000000000000001';
const USDT: Address = '0x00000000000000000000000000000000000000AA';
const GENESIS_SECONDS = 1_790_000_000;
const MIN_CONFIRMATIONS = 12;
const CHAIN_ID = 31337;

interface Sent {
  readonly to: string;
  readonly ether: string;
  readonly block: bigint;
  readonly token?: boolean;
  readonly index?: number;
}

class TwoSecondBlockNode {
  tip = 0n;
  blocksRead = 0;
  readonly sent: Array<Sent & { readonly hash: Hex }> = [];

  pay(sent: Sent): void {
    this.sent.push({ ...sent, hash: padHex(toHex(this.sent.length + 1), { size: 32 }) });
  }

  timeOf(block: bigint): Date {
    return new Date((GENESIS_SECONDS + Number(block) * 2) * 1_000);
  }

  private logOf(s: Sent & { readonly hash: Hex }) {
    return {
      address: USDT,
      topics: [ERC20_TRANSFER_TOPIC, padHex(PAYER, { size: 32 }), padHex(s.to as Hex, { size: 32 })],
      data: padHex(toHex(parseEther(s.ether)), { size: 32 }),
      transactionHash: s.hash,
      blockNumber: s.block,
      logIndex: 3,
    };
  }

  client() {
    return {
      getBlockNumber: async () => this.tip,
      getBlock: async ({ blockNumber, includeTransactions }: { blockNumber: bigint; includeTransactions?: boolean }) => {
        if (includeTransactions) this.blocksRead += 1;
        return {
          number: blockNumber,
          timestamp: BigInt(GENESIS_SECONDS) + blockNumber * 2n,
          transactions: this.sent
            .filter((s) => !s.token && s.block === blockNumber)
            .map((s) => ({ to: s.to, from: PAYER, value: parseEther(s.ether), hash: s.hash, transactionIndex: s.index ?? 0 })),
        };
      },
      getLogs: async ({ args, fromBlock, toBlock }: { args: { to: readonly string[] }; fromBlock: bigint; toBlock: bigint }) =>
        this.sent.filter((s) => s.token && args.to.includes(s.to) && s.block >= fromBlock && s.block <= toBlock).map((s) => this.logOf(s)),
      getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
        const s = this.sent.find((candidate) => candidate.hash === hash);
        if (!s) throw new Error('unknown transaction');
        return {
          status: 'success',
          transactionHash: s.hash,
          blockNumber: s.block,
          transactionIndex: s.index ?? 0,
          to: s.token ? USDT : s.to,
          logs: s.token ? [this.logOf(s)] : [],
        };
      },
      getBalance: async ({ address }: { address: string }) =>
        this.sent.filter((s) => !s.token && s.to === address).reduce((sum, s) => sum + parseEther(s.ether), 0n),
      getTransactionCount: async () => 0,
    };
  }
}

describe('a restarted svc-pay remembers every transfer to an open payment', () => {
  let stop: () => Promise<void> = async () => undefined;
  let db: TestDatabase | undefined;
  let node: TwoSecondBlockNode;

  beforeAll(async () => {
    let url = process.env.TEST_DATABASE_URL?.trim();
    if (!url) {
      const container = await testPostgres('postgres:16-alpine').withDatabase('pay_restart_test').start();
      url = container.getConnectionUri();
      stop = async () => {
        await container.stop();
      };
    }
    db = await createTestDatabase({ service: 'pay', url, migrations });
  });

  afterAll(async () => {
    await db?.drop();
    await stop();
  });

  beforeEach(async () => {
    node = new TwoSecondBlockNode();
    await db!.sql`TRUNCATE pay.crypto_inbound_transfers, pay.crypto_deposit_scans`;
  });

  function boot() {
    const chain = new EvmLiveChain({
      rpcUrl: 'http://127.0.0.1:9',
      chainId: CHAIN_ID,
      deposits: TestnetDepositAddresses.fromFixturePhrase('test test test test test test test test test test test junk'),
      signer: null,
      assets: parseEvmAssets(`ETH:native,USDT:${USDT}:18`),
      broadcasts: new MemoryBroadcastStore(),
      inboundTransfers: new PostgresInboundTransferStore(db!.sql),
      minConfirmations: MIN_CONFIRMATIONS,
    });
    Reflect.set(chain, 'public', node.client());
    const rail = new CryptoNativeAdapter({ chain, secret: 's'.repeat(32), minConfirmations: MIN_CONFIRMATIONS, toleranceSeconds: 300 });
    const restore = (paymentId: string, assetId: string, createdAt: Date) =>
      restoreOpenDepositWatches(
        chain,
        async () => [{ paymentId, assetId, createdAt }],
        (message, extra) => {
          throw new Error(`${message} ${JSON.stringify(extra)}`);
        },
      );
    const authorize = (paymentId: string, assetId: string) =>
      rail.authorize({ paymentId, merchantId: 'm', amount: parseAmount('100'), assetId, method: 'crypto' });
    return { chain, rail, restore, authorize };
  }

  // Catches: a restart that sums a payment from recent blocks only, so a bill paid in two parts reads as short;
  // types cannot see it, and the node is stubbed because the gap is thousands of blocks.
  it('adds a part paid long before the restart to the part paid after it, without reading the old blocks again', async () => {
    node.tip = 10_000n;
    const before = boot();
    const address = await before.chain.acceptanceAddress('pay-two-parts', 'ETH');
    expect(await before.authorize('pay-two-parts', 'ETH')).toMatchObject({ status: 'pending' });
    node.pay({ to: address, ether: '60', block: 10_010n });
    node.tip = 10_100n;
    expect(await before.authorize('pay-two-parts', 'ETH')).toMatchObject({ status: 'pending', amount: parseAmount('60') });

    node.pay({ to: address, ether: '40', block: 13_700n });
    node.tip = 13_800n;
    node.blocksRead = 0;
    const after = boot();
    await after.restore('pay-two-parts', 'ETH', node.timeOf(10_000n));
    expect(await after.authorize('pay-two-parts', 'ETH')).toMatchObject({ status: 'authorized', amount: parseAmount('100') });
    expect(node.blocksRead).toBeLessThan(3_800);
  });

  // Catches: a payment made in full while svc-pay was down for longer than its look-back never showing as paid.
  it.each(['ETH', 'USDT'])('finds a %s payment made in full while svc-pay was down', async (assetId) => {
    node.tip = 20_000n;
    const address = await boot().chain.acceptanceAddress('pay-while-down', assetId);
    node.pay({ to: address, ether: '100', block: 20_050n, token: assetId === 'USDT' });
    node.tip = 25_000n;

    const after = boot();
    expect(await after.authorize('pay-while-down', assetId)).toMatchObject({ status: 'pending' });
    await after.restore('pay-while-down', assetId, node.timeOf(20_000n));
    expect(await after.authorize('pay-while-down', assetId)).toMatchObject({ status: 'authorized', amount: parseAmount('100') });
  });

  // Catches: an abandoned checkout making every restart read the chain from the day it was opened.
  it('does not read whole blocks for an old payment nobody paid', async () => {
    node.tip = 1_000_000n;
    const after = boot();
    await after.restore('pay-abandoned', 'ETH', node.timeOf(5n));
    await after.chain.refresh();
    expect(node.blocksRead).toBe(0);
  });

  // Catches: a transfer still too shallow to be final being saved, or the scan being marked past it.
  it('keeps only final transfers, and reads a shallow one again after the restart', async () => {
    node.tip = 1_000n;
    const before = boot();
    const address = await before.chain.acceptanceAddress('pay-shallow', 'ETH');
    node.pay({ to: address, ether: '100', block: 995n });
    expect(await before.authorize('pay-shallow', 'ETH')).toMatchObject({ status: 'pending', amount: 0n });
    const store = new PostgresInboundTransferStore(db!.sql);
    expect(await store.transfersTo(CHAIN_ID, address as Address)).toEqual([]);
    expect((await store.scanOf(CHAIN_ID, address as Address))!.scannedTo).toBe(989n);

    node.tip = 4_000n;
    expect(await boot().authorize('pay-shallow', 'ETH')).toMatchObject({ status: 'authorized', amount: parseAmount('100') });
    expect(await store.transfersTo(CHAIN_ID, address as Address)).toHaveLength(1);
  });

  // Catches: one native transfer counted twice because a reorg mined it again at another index; only the sum shows it.
  it('counts a native transfer once when a reorg mines it again at another place', async () => {
    node.tip = 1_000n;
    const { chain, authorize } = boot();
    const address = await chain.acceptanceAddress('pay-reorged', 'ETH');
    node.pay({ to: address, ether: '60', block: 1_000n });
    expect(await authorize('pay-reorged', 'ETH')).toMatchObject({ status: 'pending', amount: 0n });

    node.sent.splice(0, 1, { ...node.sent[0]!, block: 1_002n, index: 4 });
    node.tip = 1_050n;
    expect(await authorize('pay-reorged', 'ETH')).toMatchObject({ status: 'pending', amount: parseAmount('60') });
  });

  // Catches: a captured payment that cannot be refunded after a restart because its transfer is no longer known.
  it('still knows the transfer of a captured payment, which no restore watches', async () => {
    node.tip = 1_000n;
    const before = boot();
    const address = await before.chain.acceptanceAddress('pay-captured', 'ETH');
    node.pay({ to: address, ether: '100', block: 1_001n });
    node.tip = 1_050n;
    expect(await before.authorize('pay-captured', 'ETH')).toMatchObject({ status: 'authorized' });

    node.tip = 9_000n;
    expect(await boot().rail.capture(address)).toMatchObject({ ok: true, amount: parseAmount('100') });
  });

  // Catches: a narrower scan from a second process overwriting a wider one, hiding blocks nobody read.
  it('replaces a stored scan only with one that contains it', async () => {
    const store = new PostgresInboundTransferStore(db!.sql);
    const scan = (scannedFrom: bigint, scannedTo: bigint) => ({ address: PAYER, scannedFrom, scannedFromTime: 5_000, scannedTo });
    await store.save(CHAIN_ID, [], [scan(100n, 200n)]);
    await store.save(CHAIN_ID, [], [scan(150n, 900n)]);
    await store.save(CHAIN_ID, [], [scan(50n, 120n)]);
    expect(await store.scanOf(CHAIN_ID, PAYER)).toEqual(scan(100n, 200n));
    await store.save(CHAIN_ID, [], [scan(50n, 250n)]);
    expect(await store.scanOf(CHAIN_ID, PAYER)).toEqual(scan(50n, 250n));
  });
});
