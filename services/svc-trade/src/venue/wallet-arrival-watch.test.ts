import { describe, expect, it } from 'vitest';
import { parseAmount } from '@intafaced/ledger-client/money';
import {
  WalletArrivalWatch,
  WalletWatchSettingError,
  parseWatchedTokens,
  unitsToAmount,
  walletWatchFromEnv,
  type WalletArrivalNotice,
  type WalletTransfer,
  type WalletTransferSource,
} from './wallet-arrival-watch.js';
const PERSON = '11111111-1111-4111-8111-1111111111d1';
const OTHER = '11111111-1111-4111-8111-1111111111d2';
const WALLET = '0x9bb0f37bc88fb3c07b7751088419c1e2dbe8f395';
const STRANGER = '0x00000000000000000000000000000000000000aa';
const tx = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;

function chain() {
  let head = 100n;
  const logs: WalletTransfer[] = [];
  const reads: { wallets: readonly string[]; from: bigint; to: bigint }[] = [];
  let fail = false;
  const source: WalletTransferSource = {
    chainId: 421614,
    settledHead: async () => head,
    transfersTo: async (wallets, from, to) => {
      if (fail) throw new Error('TEST rpc down');
      reads.push({ wallets, from, to });
      return logs.filter((l) => l.blockNumber >= from && l.blockNumber <= to && wallets.includes(l.to.toLowerCase()));
    },
  };
  const send = (to: string, amount: string, block: bigint, logIndex = 0) =>
    logs.push({
      to,
      asset: 'USDC',
      amount: parseAmount(amount),
      txHash: tx(Number(block) * 10 + logIndex),
      logIndex,
      blockNumber: block,
      at: new Date(Date.UTC(2026, 11, 13)),
    });
  return { source, send, reads, setHead: (h: bigint) => (head = h), setFail: (f: boolean) => (fail = f) };
}

function watchOn(c: ReturnType<typeof chain>, wallets = [{ userId: PERSON, owner: WALLET.toUpperCase().replace('0X', '0x') }]) {
  const published: { userId: string; notice: WalletArrivalNotice }[] = [];
  let refuse = false;
  const watch = new WalletArrivalWatch({
    source: c.source,
    wallets: async () => ({ test: true, wallets }),
    publish: async (userId, notice) => {
      if (refuse) throw new Error('TEST bus down');
      published.push({ userId, notice });
    },
    maxBlocks: 50n,
  });
  return { watch, published, refuseBus: (r: boolean) => (refuse = r) };
}

describe('the wallet arrival watch', () => {
  it('starts at the head it first reads, then sends one notice per transfer into the person own wallet', async () => {
    const c = chain();
    c.send(WALLET, '7', 90n);
    const w = watchOn(c);
    await w.watch.tick();
    expect(w.published).toEqual([]);
    c.send(WALLET, '25', 101n, 3);
    c.send(STRANGER, '9', 101n, 4);
    c.setHead(105n);
    await w.watch.tick();
    expect(w.published).toEqual([
      {
        userId: PERSON,
        notice: {
          transferKey: `wallet-in:421614:${tx(1013)}:3`,
          chainId: 421614,
          wallet: WALLET,
          asset: 'USDC',
          amount: '25',
          txHash: tx(1013),
          test: true,
          receivedAt: '2026-12-13T00:00:00.000Z',
        },
      },
    ]);
    await w.watch.tick();
    expect(w.published).toHaveLength(1);
  });

  it('reads a long stall in steps of at most maxBlocks, each block once', async () => {
    const c = chain();
    const w = watchOn(c);
    await w.watch.tick();
    c.setHead(220n);
    c.send(WALLET, '1', 180n);
    expect(await w.watch.tick()).toMatchObject({ fromBlock: 101n, toBlock: 150n });
    expect(await w.watch.tick()).toMatchObject({ fromBlock: 151n, toBlock: 200n, published: 1 });
    expect(await w.watch.tick()).toMatchObject({ fromBlock: 201n, toBlock: 220n, published: 0 });
  });
  it('a failed chain read or bus send re-reads the same blocks next tick', async () => {
    const c = chain();
    const w = watchOn(c);
    await w.watch.tick();
    c.send(WALLET, '25', 102n);
    c.setHead(103n);
    c.setFail(true);
    await expect(w.watch.tick()).rejects.toThrow('TEST rpc down');
    c.setFail(false);
    w.refuseBus(true);
    await expect(w.watch.tick()).rejects.toThrow('TEST bus down');
    w.refuseBus(false);
    expect(await w.watch.tick()).toMatchObject({ fromBlock: 101n, toBlock: 103n, published: 1 });
  });

  it('tells each person who signs with the wallet, and reads nothing while nobody has one', async () => {
    const c = chain();
    const none = watchOn(c, []);
    await none.watch.tick();
    c.setHead(101n);
    await none.watch.tick();
    expect(c.reads).toEqual([]);
    const both = watchOn(c, [
      { userId: PERSON, owner: WALLET },
      { userId: OTHER, owner: WALLET },
      { userId: PERSON, owner: WALLET },
    ]);
    await both.watch.tick();
    c.send(WALLET, '2', 102n);
    c.setHead(102n);
    await both.watch.tick();
    expect(both.published.map((p) => p.userId)).toEqual([PERSON, OTHER]);
  });
});

describe('the wallet watch settings', () => {
  it('reads ASSET:0xaddress:decimals and refuses anything else', () => {
    expect(parseWatchedTokens(' USDC:0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d:6 ')).toEqual([
      { asset: 'USDC', address: '0x75faf114eafb1bdbe2f0316df893fd58ce46aa4d', decimals: 6 },
    ]);
    expect(() => parseWatchedTokens('USDC')).toThrow(WalletWatchSettingError);
    expect(() => parseWatchedTokens(' , ')).toThrow(WalletWatchSettingError);
  });

  it('scales base units to an exact amount, never through a float', () => {
    expect(unitsToAmount(25_000_001n, 6)).toBe(parseAmount('25.000001'));
    expect(unitsToAmount(1n, 18)).toBe(parseAmount('0.000000000000000001'));
    expect(() => unitsToAmount(1n, 19)).toThrow(WalletWatchSettingError);
  });
});

describe('walletWatchFromEnv', () => {
  const blank = {
    TRADE_WALLET_WATCH_RPC_URL: '',
    TRADE_WALLET_WATCH_CHAIN_ID: '',
    TRADE_WALLET_WATCH_TOKENS: '',
    TRADE_WALLET_WATCH_CONFIRMATIONS: '',
  };
  it('all blank is off; some blank or malformed refuses', () => {
    expect(walletWatchFromEnv(blank)).toBeNull();
    expect(() => walletWatchFromEnv({ ...blank, TRADE_WALLET_WATCH_RPC_URL: 'http://127.0.0.1:8545' })).toThrow(WalletWatchSettingError);
    const set = {
      TRADE_WALLET_WATCH_RPC_URL: 'http://127.0.0.1:8545',
      TRADE_WALLET_WATCH_CHAIN_ID: '421614',
      TRADE_WALLET_WATCH_TOKENS: 'USDC:0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d:6',
      TRADE_WALLET_WATCH_CONFIRMATIONS: '2',
    };
    expect(walletWatchFromEnv(set)?.chainId).toBe(421614);
    expect(() => walletWatchFromEnv({ ...set, TRADE_WALLET_WATCH_CHAIN_ID: 'arb' })).toThrow(WalletWatchSettingError);
    expect(() => walletWatchFromEnv({ ...set, TRADE_WALLET_WATCH_CONFIRMATIONS: '-1' })).toThrow(WalletWatchSettingError);
  });
});
