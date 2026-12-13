import { formatAmount, type Amount } from '@intafaced/ledger-client/money';
import type { Payload } from '@intafaced/events';
import { createPublicClient, http, parseAbiItem, type Address } from 'viem';

export type WalletArrivalNotice = Omit<Payload<'walletArrivalConfirmed'>, 'userId'>;
export interface WalletTransfer {
  readonly to: string;
  readonly asset: string;
  readonly amount: Amount;
  readonly txHash: string;
  readonly logIndex: number;
  readonly blockNumber: bigint;
  readonly at: Date;
}

export interface WalletTransferSource {
  readonly chainId: number;
  settledHead(): Promise<bigint>;
  transfersTo(wallets: readonly string[], fromBlock: bigint, toBlock: bigint): Promise<readonly WalletTransfer[]>;
}

export interface WalletArrivalWatchDeps {
  readonly source: WalletTransferSource;
  readonly wallets: () => Promise<{
    readonly test: boolean;
    readonly wallets: readonly { readonly userId: string; readonly owner: string }[];
  }>;
  readonly publish: (userId: string, notice: WalletArrivalNotice) => Promise<void>;
  readonly maxBlocks: bigint;
}
export class WalletArrivalWatch {
  private next: bigint | null = null;

  constructor(private readonly deps: WalletArrivalWatchDeps) {}

  async tick(): Promise<{ published: number; fromBlock: bigint | null; toBlock: bigint | null }> {
    const head = await this.deps.source.settledHead();
    if (this.next === null) {
      this.next = head + 1n;
      return { published: 0, fromBlock: null, toBlock: null };
    }
    if (head < this.next) return { published: 0, fromBlock: null, toBlock: null };
    const fromBlock = this.next;
    const toBlock = head - fromBlock + 1n > this.deps.maxBlocks ? fromBlock + this.deps.maxBlocks - 1n : head;
    const owners = new Map<string, string[]>();
    const { test, wallets } = await this.deps.wallets();
    for (const w of wallets) {
      const owner = w.owner.toLowerCase();
      const users = owners.get(owner) ?? [];
      if (!users.includes(w.userId)) users.push(w.userId);
      owners.set(owner, users);
    }
    let published = 0;
    if (owners.size > 0) {
      const transfers = [...(await this.deps.source.transfersTo([...owners.keys()], fromBlock, toBlock))].sort((a, b) =>
        a.blockNumber < b.blockNumber ? -1 : a.blockNumber > b.blockNumber ? 1 : a.logIndex - b.logIndex,
      );
      for (const t of transfers) {
        const users = owners.get(t.to.toLowerCase());
        if (!users) continue;
        const txHash = t.txHash.toLowerCase();
        const notice: WalletArrivalNotice = {
          transferKey: `wallet-in:${this.deps.source.chainId}:${txHash}:${t.logIndex}`,
          chainId: this.deps.source.chainId,
          wallet: t.to.toLowerCase(),
          asset: t.asset,
          amount: formatAmount(t.amount),
          txHash,
          test,
          receivedAt: t.at.toISOString(),
        };
        for (const userId of users) {
          await this.deps.publish(userId, notice);
          published++;
        }
      }
    }
    this.next = toBlock + 1n;
    return { published, fromBlock, toBlock };
  }
}

export interface WatchedToken {
  readonly asset: string;
  readonly address: string;
  readonly decimals: number;
}

export class WalletWatchSettingError extends Error {
  readonly code = 'trade.wallet_watch_setting_invalid';
}
export function parseWatchedTokens(raw: string): readonly WatchedToken[] {
  const out: WatchedToken[] = [];
  for (const part of raw
    .split(',')
    .map((p) => p.trim())
    .filter((p) => p !== '')) {
    const m = /^([A-Za-z0-9.]{1,32}):(0x[0-9a-fA-F]{40}):(\d{1,2})$/.exec(part);
    const [, asset, address, decimals] = m ?? [];
    if (asset === undefined || address === undefined || decimals === undefined)
      throw new WalletWatchSettingError(`TRADE_WALLET_WATCH_TOKENS: "${part}" is not ASSET:0xaddress:decimals`);
    out.push({ asset, address: address.toLowerCase(), decimals: Number(decimals) });
  }
  if (out.length === 0) throw new WalletWatchSettingError('TRADE_WALLET_WATCH_TOKENS names no token');
  return out;
}
export function unitsToAmount(units: bigint, decimals: number): Amount {
  if (decimals > 18) throw new WalletWatchSettingError(`a token with ${decimals} decimals is finer than an Amount holds`);
  const amount: Amount = units * 10n ** BigInt(18 - decimals);
  return amount;
}

const TRANSFER = parseAbiItem('event Transfer(address indexed from, address indexed to, uint256 value)');
const WALLETS_PER_READ = 200;
const isAddress = (a: string): a is Address => /^0x[0-9a-fA-F]{40}$/.test(a);
export function evmWalletTransferSource(input: {
  rpcUrl: string;
  chainId: number;
  tokens: readonly WatchedToken[];
  confirmations: bigint;
}): WalletTransferSource {
  const client = createPublicClient({ transport: http(input.rpcUrl) });
  const byAddress = new Map(input.tokens.map((t) => [t.address, t]));
  const blockTimes = new Map<bigint, Date>();
  const timeOf = async (blockNumber: bigint) => {
    const kept = blockTimes.get(blockNumber);
    if (kept) return kept;
    const block = await client.getBlock({ blockNumber });
    const at = new Date(Number(block.timestamp) * 1000);
    if (blockTimes.size > 1000) blockTimes.clear();
    blockTimes.set(blockNumber, at);
    return at;
  };
  return {
    chainId: input.chainId,
    async settledHead() {
      const [chainId, head] = await Promise.all([client.getChainId(), client.getBlockNumber()]);
      if (chainId !== input.chainId)
        throw new WalletWatchSettingError(`TRADE_WALLET_WATCH_RPC_URL answers chain ${chainId}, not ${input.chainId}`);
      return head - input.confirmations;
    },
    async transfersTo(wallets, fromBlock, toBlock) {
      const out: WalletTransfer[] = [];
      for (let i = 0; i < wallets.length; i += WALLETS_PER_READ) {
        const logs = await client.getLogs({
          address: input.tokens.map((t) => t.address).filter(isAddress),
          event: TRANSFER,
          args: { to: wallets.slice(i, i + WALLETS_PER_READ).filter(isAddress) },
          fromBlock,
          toBlock,
        });
        for (const log of logs) {
          const token = byAddress.get(log.address.toLowerCase());
          if (!token || log.args.to === undefined || log.args.value === undefined || log.blockNumber === null) continue;
          if (log.transactionHash === null || log.logIndex === null || log.args.value === 0n) continue;
          out.push({
            to: log.args.to.toLowerCase(),
            asset: token.asset,
            amount: unitsToAmount(log.args.value, token.decimals),
            txHash: log.transactionHash,
            logIndex: log.logIndex,
            blockNumber: log.blockNumber,
            at: await timeOf(log.blockNumber),
          });
        }
      }
      return out;
    },
  };
}
export function walletWatchFromEnv(env: {
  TRADE_WALLET_WATCH_RPC_URL: string;
  TRADE_WALLET_WATCH_CHAIN_ID: string;
  TRADE_WALLET_WATCH_TOKENS: string;
  TRADE_WALLET_WATCH_CONFIRMATIONS: string;
}): WalletTransferSource | null {
  const values = [
    env.TRADE_WALLET_WATCH_RPC_URL,
    env.TRADE_WALLET_WATCH_CHAIN_ID,
    env.TRADE_WALLET_WATCH_TOKENS,
    env.TRADE_WALLET_WATCH_CONFIRMATIONS,
  ].map((v) => v.trim());
  if (values.every((v) => v === '')) return null;
  if (values.some((v) => v === ''))
    throw new WalletWatchSettingError('TRADE_WALLET_WATCH_* are set together or not at all: one or more is blank');
  const [rpcUrl = '', chainId = '', tokens = '', confirmations = ''] = values;
  if (!/^https?:\/\//.test(rpcUrl)) throw new WalletWatchSettingError('TRADE_WALLET_WATCH_RPC_URL must be an http(s) URL');
  if (!/^[1-9]\d{0,9}$/.test(chainId)) throw new WalletWatchSettingError('TRADE_WALLET_WATCH_CHAIN_ID must be a chain id');
  if (!/^\d{1,4}$/.test(confirmations))
    throw new WalletWatchSettingError('TRADE_WALLET_WATCH_CONFIRMATIONS must be a whole number of blocks');
  return evmWalletTransferSource({
    rpcUrl,
    chainId: Number(chainId),
    tokens: parseWatchedTokens(tokens),
    confirmations: BigInt(confirmations),
  });
}
