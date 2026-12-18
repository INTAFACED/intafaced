import {
  createPublicClient,
  createWalletClient,
  defineChain,
  encodeFunctionData,
  getAddress,
  http,
  isAddress,
  keccak256,
  toBytes,
  type Address,
  type Hex,
  type PublicClient,
  type WalletClient,
} from 'viem';
import type { Amount } from '@intafaced/ledger-client';
import type { BroadcastStore } from './broadcast-store.js';
import type { ChainWatcherCursor } from './chain-watcher.js';
import {
  DepositAddressCollisionError,
  DepositAddressImportError,
  DepositAddressUnavailableError,
  MemoryDepositAddressStore,
  type AssignedDepositAddressRecord,
  type DepositAddressRecord,
  type DepositAddressStore,
  type UnavailableDepositAddressRecord,
} from './deposit-address-store.js';
import { MemoryInboundTransferStore, type DepositScan, type InboundTransferStore } from './inbound-transfer-store.js';
import { SignerChainRefusedError, SignerUnsetError, type EvmSigner } from './evm-signer.js';
import {
  DepositSourceChainRefusedError,
  DepositSourceUnsetError,
  type DepositAddressSource,
  type DerivedDepositAddress,
} from './deposit-source.js';
import { runDurableBroadcast } from './durable-broadcast.js';
import { ERC20_TRANSFER_TOPIC, fromChainUnits, requireAsset, toChainUnits, type EvmAsset } from './evm-assets.js';
import type { ChainSendLookup, ChainSendPeek, ChainSendRequest, ConfirmedTransfer, CryptoChainPort, SendDepth } from './chain-port.js';

const ERC20_TRANSFER_ABI = [
  {
    type: 'function',
    name: 'transfer',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'to', type: 'address' },
      { name: 'amount', type: 'uint256' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const;

const ERC20_TRANSFER_EVENT = {
  type: 'event',
  name: 'Transfer',
  inputs: [
    { name: 'from', type: 'address', indexed: true },
    { name: 'to', type: 'address', indexed: true },
    { name: 'value', type: 'uint256', indexed: false },
  ],
} as const;

/** How far back a newly watched address is read when nothing says when its payment began. */
const RECENT_BLOCKS = 2_000n;
/** Blocks read before progress is kept, so a long catch-up that fails resumes where it stopped. */
const SCAN_CHUNK_BLOCKS = 2_000n;
const SCAN_PARALLEL_READS = 10;
/** Node providers cap how many addresses one log filter may name. */
const LOG_FILTER_ADDRESSES = 500;
/** A stored scan may trail by this much: re-reading is free of effect, writing every block is not. */
const SCAN_SAVE_EVERY_BLOCKS = 50n;
/** Our clock and the chain's differ; start this much before a payment was created. */
const CREATION_MARGIN_MS = 3_600_000;

export interface EvmLiveChainOptions {
  readonly rpcUrl: string;
  readonly chainId: number;
  readonly chainName?: string;
  readonly deposits: DepositAddressSource | null;
  readonly depositAddresses?: DepositAddressStore;
  readonly inboundTransfers?: InboundTransferStore;
  readonly signer: EvmSigner | null;
  readonly assets: ReadonlyMap<string, EvmAsset>;
  readonly broadcasts: BroadcastStore;
  readonly minConfirmations: number;
  readonly requestTimeoutMs?: number;
}

export interface FinalizedInbound {
  readonly address: string;
  readonly transfer: ConfirmedTransfer;
  readonly blockNumber: bigint;
  readonly logIndex: number;
}

interface AddressBookEntry {
  readonly paymentId: string;
  readonly assetId: string;
  readonly address: Address;
  readonly index: bigint;
  readonly path?: string;
}

const MAX_COLLISION_PROBES = 64;

interface AddressScan {
  from: bigint;
  fromTime: number;
  next: bigint;
  saved: { readonly from: bigint; readonly to: bigint } | null;
}

interface ObservedInbound extends ConfirmedTransfer {
  readonly address: Address;
  readonly blockNumber: bigint;
  readonly logIndex: number;
  readonly inReceipt: boolean;
}

export class EvmSendRevertedError extends Error {
  readonly code = 'pay.evm_send_reverted';
  readonly txHash: string;
  readonly status: string;

  constructor(txHash: string, status: string) {
    super(`Outbound transaction ${txHash} receipt status is ${status} — refusing to report the send as success`);
    this.name = 'EvmSendRevertedError';
    this.txHash = txHash;
    this.status = status;
  }
}

export class EvmLiveChain implements CryptoChainPort {
  readonly posture = 'live' as const;
  readonly description: string;

  private readonly public: PublicClient;
  private readonly wallet: WalletClient | null;
  private readonly signer: EvmSigner | null;
  private readonly deposits: DepositAddressSource | null;
  private readonly depositAddresses: DepositAddressStore;
  private readonly assets: ReadonlyMap<string, EvmAsset>;
  private readonly broadcasts: BroadcastStore;
  private readonly minConfirmations: number;

  private readonly byPayment = new Map<string, AddressBookEntry>();
  private readonly byAddress = new Map<string, AddressBookEntry>();
  private readonly observed = new Map<string, ObservedInbound>();
  private readonly finalizedEmitted = new Set<string>();

  private readonly inbound: InboundTransferStore;
  private readonly scans = new Map<string, AddressScan>();
  private readonly createdAt = new Map<string, number>();
  private readonly storedKeys = new Set<string>();
  private readonly loadedAddresses = new Set<string>();

  private scanStart: bigint | null = null;
  private tip = 0n;
  private lastRefresh: Promise<void> = Promise.resolve();
  private nextRefresh: Promise<void> | null = null;

  constructor(private readonly options: EvmLiveChainOptions) {
    if (!Number.isInteger(options.minConfirmations) || options.minConfirmations < 1) {
      throw new Error('minConfirmations is unset. Blank refuses — never 6. Owner must set a positive integer (6 is allowed if explicit).');
    }
    const chain = defineChain({
      id: options.chainId,
      name: options.chainName ?? `pay-evm-${options.chainId}`,
      nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
      rpcUrls: { default: { http: [options.rpcUrl] } },
    });

    const transport = http(options.rpcUrl, { timeout: options.requestTimeoutMs ?? 15_000 });
    this.public = createPublicClient({ chain, transport });
    if (options.signer && !options.signer.supportsChain(options.chainId)) {
      throw new SignerChainRefusedError(options.signer.kind, options.chainId);
    }
    this.signer = options.signer;
    this.wallet = options.signer ? createWalletClient({ account: options.signer.account(), chain, transport }) : null;

    if (options.deposits && !options.deposits.supportsChain(options.chainId)) {
      throw new DepositSourceChainRefusedError(options.deposits.kind, options.chainId);
    }
    this.deposits = options.deposits;
    this.depositAddresses = options.depositAddresses ?? new MemoryDepositAddressStore();

    this.inbound = options.inboundTransfers ?? new MemoryInboundTransferStore();

    this.assets = options.assets;
    this.broadcasts = options.broadcasts;
    this.minConfirmations = options.minConfirmations;
    this.description =
      `live EVM chain id=${options.chainId} rpc=${redactRpc(options.rpcUrl)} ` +
      (this.signer ? `hot=${this.signer.address} signer=${this.signer.kind} ` : 'watch-only (no signer) ') +
      `deposits=${this.deposits?.kind ?? 'none'} assets=[${[...this.assets.keys()].join(',')}]`;
  }

  hotWalletAddress(): Address {
    return this.requireSigner().signer.address;
  }

  private requireSigner(): { readonly signer: EvmSigner; readonly wallet: WalletClient } {
    if (!this.signer || !this.wallet) {
      throw new SignerUnsetError('this chain is watch-only (custody layer off): it sends nothing.');
    }
    return { signer: this.signer, wallet: this.wallet };
  }

  private requireDeposits(): DepositAddressSource {
    if (!this.deposits) {
      throw new DepositSourceUnsetError('this chain is watch-only (custody layer off): it hands out no address of ours.');
    }
    return this.deposits;
  }

  async ping(): Promise<void> {
    const id = await this.public.getChainId();
    if (id !== this.options.chainId) {
      throw new Error(`chain id ${id} does not match configured ${this.options.chainId}`);
    }
  }

  async getDepositAssignment(paymentId: string, assetId: string): Promise<DepositAddressRecord | null> {
    return this.depositAddresses.get(this.options.chainId, paymentId, assetId);
  }

  async importVerifiedDepositAddress(input: {
    readonly paymentId: string;
    readonly assetId: string;
    readonly address: Address;
    readonly derivationIndex: bigint;
    readonly derivationPath: string;
  }): Promise<AssignedDepositAddressRecord> {
    requireAsset(this.assets, input.assetId);
    if (!isAddress(input.address)) {
      throw new DepositAddressImportError(`invalid EVM address: ${input.address}`);
    }
    const checksummed = getAddress(input.address);
    const deposits = this.requireDeposits();
    if (!deposits.verifyAssignment) {
      throw new DepositAddressImportError(`deposit source "${deposits.kind}" cannot verify original derivation assignments`);
    }
    const verified = deposits.verifyAssignment({
      address: checksummed,
      index: input.derivationIndex,
      path: input.derivationPath,
    });
    if (!verified) {
      throw new DepositAddressImportError(
        `claimed address ${checksummed} does not match source derivation at index=${input.derivationIndex} path=${input.derivationPath}`,
      );
    }
    const record = await this.depositAddresses.importVerified({
      chainId: this.options.chainId,
      paymentId: input.paymentId,
      assetId: input.assetId,
      address: checksummed,
      derivationIndex: input.derivationIndex,
      derivationPath: input.derivationPath,
    });
    this.rememberEntry({
      paymentId: record.paymentId,
      assetId: record.assetId,
      address: record.address,
      index: record.derivationIndex,
      path: record.derivationPath,
    });
    return record;
  }

  async markUnavailableDepositAddress(input: {
    readonly paymentId: string;
    readonly assetId: string;
    readonly address?: string | null;
  }): Promise<UnavailableDepositAddressRecord> {
    requireAsset(this.assets, input.assetId);
    const checksummed = input.address ? getAddress(input.address) : null;
    const record = await this.depositAddresses.markUnavailable({
      chainId: this.options.chainId,
      paymentId: input.paymentId,
      assetId: input.assetId,
      address: checksummed,
    });
    if (record.address) {
      await this.watchAddress(record.paymentId, record.assetId, record.address);
    }
    return record;
  }

  async restoreRecordedDepositAddress(input: {
    readonly paymentId: string;
    readonly assetId: string;
    readonly recordedAddress: string;
  }): Promise<DepositAddressRecord> {
    requireAsset(this.assets, input.assetId);
    if (!isAddress(input.recordedAddress)) {
      throw new DepositAddressImportError(`invalid recorded deposit address: ${input.recordedAddress}`);
    }
    const checksummed = getAddress(input.recordedAddress);
    const existing = await this.depositAddresses.get(this.options.chainId, input.paymentId, input.assetId);
    if (existing?.status === 'assigned') {
      if (existing.address.toLowerCase() !== checksummed.toLowerCase()) {
        throw new Error(`open payment ${input.paymentId} recorded address ${checksummed} disagrees with journalled ${existing.address}`);
      }
      this.rememberEntry({
        paymentId: existing.paymentId,
        assetId: existing.assetId,
        address: existing.address,
        index: existing.derivationIndex,
        path: existing.derivationPath,
      });
      return existing;
    }
    if (existing?.status === 'unavailable') {
      if (existing.address && existing.address.toLowerCase() !== checksummed.toLowerCase()) {
        throw new Error(
          `open payment ${input.paymentId} recorded address ${checksummed} disagrees with unavailable record ${existing.address}`,
        );
      }
      return this.markUnavailableDepositAddress({
        paymentId: input.paymentId,
        assetId: input.assetId,
        address: checksummed,
      });
    }

    const deposits = this.requireDeposits();
    const primary = this.deriveCandidate(input.paymentId, input.assetId, 0);
    const primaryMatches =
      primary.address.toLowerCase() === checksummed.toLowerCase() && (!deposits.verifyAssignment || deposits.verifyAssignment(primary));
    if (primaryMatches) {
      const imported = await this.depositAddresses.importVerified({
        chainId: this.options.chainId,
        paymentId: input.paymentId,
        assetId: input.assetId,
        address: primary.address,
        derivationIndex: primary.index,
        derivationPath: primary.path,
      });
      this.rememberEntry({
        paymentId: imported.paymentId,
        assetId: imported.assetId,
        address: imported.address,
        index: imported.derivationIndex,
        path: imported.derivationPath,
      });
      return imported;
    }

    return this.markUnavailableDepositAddress({
      paymentId: input.paymentId,
      assetId: input.assetId,
      address: checksummed,
    });
  }

  private rememberEntry(entry: AddressBookEntry): void {
    const key = `${entry.paymentId}\0${entry.assetId}`;
    const taken = this.byAddress.get(entry.address.toLowerCase());
    if (taken && (taken.paymentId !== entry.paymentId || taken.assetId !== entry.assetId)) {
      throw new DepositAddressCollisionError(
        `Deposit address collision between ${taken.paymentId}/${taken.assetId} and ${entry.paymentId}/${entry.assetId}`,
      );
    }
    this.byPayment.set(key, entry);
    this.byAddress.set(entry.address.toLowerCase(), entry);
  }

  private deriveCandidate(paymentId: string, assetId: string, collisionOffset: number): DerivedDepositAddress {
    const deposits = this.requireDeposits();
    if (deposits.deriveAddress) {
      return deposits.deriveAddress(paymentId, assetId, collisionOffset);
    }
    if (collisionOffset > 0) {
      throw new DepositAddressCollisionError(
        `Deposit address collision for ${paymentId}/${assetId} and source "${deposits.kind}" has no indexed fallback`,
      );
    }
    const index = BigInt(stableDepositIndex(paymentId, assetId));
    return {
      address: getAddress(deposits.addressFor(paymentId, assetId)),
      index,
      path: `source:${deposits.kind}:${index.toString()}`,
    };
  }

  async acceptanceAddress(paymentId: string, assetId: string): Promise<string> {
    requireAsset(this.assets, assetId);
    const deposits = this.requireDeposits();
    const key = `${paymentId}\0${assetId}`;
    const existing = this.byPayment.get(key);
    if (existing && existing.index >= 0n) return existing.address;

    const stored = await this.depositAddresses.get(this.options.chainId, paymentId, assetId);
    if (stored) {
      if (stored.status === 'unavailable') {
        throw new DepositAddressUnavailableError(paymentId, assetId);
      }
      this.rememberEntry({
        paymentId: stored.paymentId,
        assetId: stored.assetId,
        address: stored.address,
        index: stored.derivationIndex,
        path: stored.derivationPath,
      });
      return stored.address;
    }

    for (let offset = 0; offset < MAX_COLLISION_PROBES; offset++) {
      const candidate = this.deriveCandidate(paymentId, assetId, offset);
      const takenLocal = this.byAddress.get(candidate.address.toLowerCase());
      if (takenLocal && (takenLocal.paymentId !== paymentId || takenLocal.assetId !== assetId)) {
        if (!deposits.deriveAddress) {
          throw new DepositAddressCollisionError('Deposit address collision between two payments — refusing to hand one address to both');
        }
        continue;
      }

      const claimed = await this.depositAddresses.claim({
        chainId: this.options.chainId,
        paymentId,
        assetId,
        address: candidate.address,
        derivationIndex: candidate.index,
        derivationPath: candidate.path,
      });
      if (claimed.kind === 'unavailable') {
        throw new DepositAddressUnavailableError(paymentId, assetId);
      }
      if (claimed.kind === 'assigned') {
        this.rememberEntry({
          paymentId: claimed.record.paymentId,
          assetId: claimed.record.assetId,
          address: claimed.record.address,
          index: claimed.record.derivationIndex,
          path: claimed.record.derivationPath,
        });
        return claimed.record.address;
      }
      if (!deposits.deriveAddress) {
        throw new DepositAddressCollisionError(
          `Deposit address collision between ${claimed.owner.paymentId}/${claimed.owner.assetId} and ${paymentId}/${assetId} — refusing to hand one address to both`,
        );
      }
    }

    throw new DepositAddressCollisionError(
      `Deposit address collision for ${paymentId}/${assetId} exceeded ${MAX_COLLISION_PROBES} deterministic slots`,
    );
  }

  async watchAddress(paymentId: string, assetId: string, address: string): Promise<string> {
    requireAsset(this.assets, assetId);
    if (!isAddress(address)) throw new Error('A receiving address must be an EVM address');
    const key = `${paymentId}\0${assetId}`;
    const existing = this.byPayment.get(key);
    if (existing) {
      if (existing.address.toLowerCase() !== address.toLowerCase()) throw new Error('A payment cannot be watched at two addresses');
      return existing.address;
    }
    const checksummed = getAddress(address);
    const taken = this.byAddress.get(checksummed.toLowerCase());
    if (taken && (taken.paymentId !== paymentId || taken.assetId !== assetId)) {
      throw new Error('Receiving address collision between two payments — refusing to watch one address for both');
    }
    const entry: AddressBookEntry = { paymentId, assetId, address: checksummed, index: -1n };
    this.byPayment.set(key, entry);
    this.byAddress.set(checksummed.toLowerCase(), entry);
    return checksummed;
  }

  async inboundTransfer(address: string): Promise<ConfirmedTransfer | null> {
    return (await this.inboundTransfers(address))[0] ?? null;
  }

  async inboundTransfers(address: string): Promise<readonly ConfirmedTransfer[]> {
    if (!isAddress(address)) return [];
    const addr = getAddress(address).toLowerCase();
    await this.loadStored(addr);
    await this.refresh();
    return [...this.observed.values()]
      .filter((observed) => observed.address.toLowerCase() === addr && observed.inReceipt)
      .sort(compareObserved)
      .map(toTransfer);
  }

  async lookupSend(idempotencyKey: string): Promise<ChainSendLookup> {
    const hash = await this.broadcasts.get(idempotencyKey);
    if (hash) return { state: 'sent', txHash: hash, amount: null, assetId: null };
    if (await this.broadcasts.hasSigned(idempotencyKey)) return { state: 'unknown' };
    const closed = await this.broadcasts.close(idempotencyKey);
    if (closed === 'held') {
      const landed = await this.broadcasts.get(idempotencyKey);
      if (landed) return { state: 'sent', txHash: landed, amount: null, assetId: null };
      return { state: 'unknown' };
    }
    return { state: 'not_sent', closed };
  }

  async peekSend(idempotencyKey: string): Promise<ChainSendPeek> {
    const hash = await this.broadcasts.get(idempotencyKey);
    if (hash) return { state: 'sent', txHash: hash, amount: null, assetId: null };
    if (await this.broadcasts.hasSigned(idempotencyKey)) return { state: 'unknown' };
    return { state: 'none' };
  }

  async sendDepth(idempotencyKey: string): Promise<SendDepth> {
    const hash = await this.broadcasts.get(idempotencyKey);
    if (!hash) return null;
    const receipt = await this.receiptFor(hash as Hex);
    if (!receipt) return 0;
    const tip = await this.public.getBlockNumber();
    const blocks = tip - receipt.blockNumber + 1n;
    const depth = blocks < 0n ? 0 : Number(blocks);
    return receipt.status === 'reverted' ? { reverted: true, depth } : depth;
  }

  async send(request: ChainSendRequest): Promise<{ txHash: string }> {
    if (!this.signer && (await this.broadcasts.close(request.idempotencyKey)) === 'held') {
      throw new Error(`send ${request.idempotencyKey} was signed before this chain went watch-only; its outcome is unknown`);
    }
    const { signer, wallet } = this.requireSigner();
    if (!isAddress(request.to)) {
      throw new Error(`Outbound destination is not an address: ${request.to}`);
    }
    const asset = requireAsset(this.assets, request.assetId);
    const units = toChainUnits(request.amount, asset.decimals);
    if (units <= 0n) throw new Error('Outbound amount must be positive');

    const to = getAddress(request.to);
    const stored = await runDurableBroadcast({
      store: this.broadcasts,
      idempotencyKey: request.idempotencyKey,
      sign: async () => {
        const chain = wallet.chain;
        if (asset.kind === 'native') {
          const prepared = await wallet.prepareTransactionRequest({
            account: signer.account(),
            to,
            value: units,
            chain,
          });
          return wallet.signTransaction({ ...prepared, chain });
        }
        const prepared = await wallet.prepareTransactionRequest({
          account: signer.account(),
          to: asset.address,
          data: encodeFunctionData({
            abi: ERC20_TRANSFER_ABI,
            functionName: 'transfer',
            args: [to, units],
          }),
          chain,
        });
        return wallet.signTransaction({ ...prepared, chain });
      },
      broadcast: async (signedRaw) => this.public.sendRawTransaction({ serializedTransaction: signedRaw as Hex }),
    });

    const receipt = await this.public.waitForTransactionReceipt({
      hash: stored as Hex,
      confirmations: this.minConfirmations,
    });
    if (receipt.status !== 'success') {
      throw new EvmSendRevertedError(stored, receipt.status);
    }
    return { txHash: stored };
  }

  /** The payment at `address` began at `createdAt`: its transfers are read from then, however many blocks ago. */
  scanSince(address: string, createdAt: Date): void {
    const key = address.toLowerCase();
    this.createdAt.set(key, Math.min(createdAt.getTime(), this.createdAt.get(key) ?? Number.POSITIVE_INFINITY));
  }

  /** One scan runs at a time. Callers that arrive during a scan share the next one, which sees their address. */
  refresh(): Promise<void> {
    if (this.nextRefresh) return this.nextRefresh;
    const run = this.lastRefresh.then(() => {
      this.nextRefresh = null;
      return this.scanToTip();
    });
    this.nextRefresh = run;
    this.lastRefresh = run.catch(() => undefined);
    return run;
  }

  private async scanToTip(): Promise<void> {
    const tip = await this.public.getBlockNumber();
    this.tip = tip;
    await this.openScans(tip);
    await this.skipUntouched(tip);

    for (;;) {
      const from = [...this.scans.values()].reduce((least, scan) => (scan.next < least ? scan.next : least), tip + 1n);
      if (from > tip) break;
      const to = from + SCAN_CHUNK_BLOCKS - 1n < tip ? from + SCAN_CHUNK_BLOCKS - 1n : tip;
      const reading = [...this.scans.entries()].filter(([, scan]) => scan.next <= to);
      const entries = reading.flatMap(([address]) => this.byAddress.get(address) ?? []);
      await this.scanNative(entries, from, to);
      await this.scanErc20(entries, from, to);
      for (const [, scan] of reading) scan.next = to + 1n;
      await this.recomputeConfirmations();
      await this.saveSettled(tip);
      if (to === tip) return;
    }
    await this.recomputeConfirmations();
  }

  private async loadStored(address: string): Promise<void> {
    if (this.loadedAddresses.has(address)) return;
    for (const stored of await this.inbound.transfersTo(this.options.chainId, getAddress(address))) {
      const key = observationKey(stored.address, stored.txHash, stored.logIndex);
      this.storedKeys.add(key);
      if (!this.observed.has(key)) this.observed.set(key, { ...stored, confirmations: 0, inReceipt: false });
    }
    this.loadedAddresses.add(address);
  }

  private async openScans(tip: bigint): Promise<void> {
    let recent: Promise<{ from: bigint; fromTime: number }> | null = null;
    for (const address of [...this.byAddress.keys()]) {
      let scan = this.scans.get(address);
      if (!scan) {
        await this.loadStored(address);
        const held = this.scanStart === null ? await this.inbound.scanOf(this.options.chainId, getAddress(address)) : null;
        if (held) {
          scan = {
            from: held.scannedFrom,
            fromTime: held.scannedFromTime,
            next: held.scannedTo + 1n,
            saved: { from: held.scannedFrom, to: held.scannedTo },
          };
        } else {
          const start = await (recent ??= this.recentStart(tip));
          scan = { ...start, next: start.from, saved: null };
        }
        this.scans.set(address, scan);
      }
      const createdAt = this.createdAt.get(address);
      if (createdAt === undefined) continue;
      if (createdAt < scan.fromTime) {
        const from = await this.firstBlockAt(createdAt - CREATION_MARGIN_MS, tip);
        if (from < scan.from) {
          scan.from = from;
          scan.next = from;
        }
        scan.fromTime = createdAt;
      }
      this.createdAt.delete(address);
    }
  }

  private async recentStart(tip: bigint): Promise<{ from: bigint; fromTime: number }> {
    const from = this.scanStart ?? (tip > RECENT_BLOCKS ? tip - RECENT_BLOCKS : 0n);
    return { from, fromTime: from === 0n || this.scanStart !== null ? 0 : await this.blockTime(from) };
  }

  private async blockTime(blockNumber: bigint): Promise<number> {
    return Number((await this.public.getBlock({ blockNumber })).timestamp) * 1_000;
  }

  private async firstBlockAt(time: number, tip: bigint): Promise<bigint> {
    let low = 0n;
    let high = tip;
    while (low < high) {
      const middle = (low + high) / 2n;
      if ((await this.blockTime(middle)) < time) low = middle + 1n;
      else high = middle;
    }
    return low;
  }

  /** A native scan reads whole blocks. An account with no balance that never sent anything never received anything either. */
  private async skipUntouched(tip: bigint): Promise<void> {
    const behind = [...this.scans.entries()].filter(([address, scan]) => {
      const entry = this.byAddress.get(address);
      return tip - scan.next >= RECENT_BLOCKS && entry !== undefined && this.assets.get(entry.assetId)?.kind === 'native';
    });
    for (let i = 0; i < behind.length; i += SCAN_PARALLEL_READS) {
      await Promise.all(
        behind.slice(i, i + SCAN_PARALLEL_READS).map(async ([key, scan]) => {
          const address = getAddress(key);
          const [balance, sent] = await Promise.all([
            this.public.getBalance({ address, blockNumber: tip }),
            this.public.getTransactionCount({ address, blockNumber: tip }),
          ]);
          if (balance === 0n && sent === 0) scan.next = tip + 1n;
        }),
      );
    }
  }

  /** Keeps what is now final. A scan is never marked past a transfer whose receipt could not be read. */
  private async saveSettled(tip: bigint): Promise<void> {
    const settled = tip - BigInt(this.minConfirmations) + 1n;
    const transfers = [...this.observed.entries()].filter(
      ([key, seen]) => seen.inReceipt && seen.confirmations >= this.minConfirmations && !this.storedKeys.has(key),
    );
    const unread = new Map<string, bigint>();
    for (const seen of this.observed.values()) {
      if (seen.inReceipt) continue;
      const address = seen.address.toLowerCase();
      const least = unread.get(address);
      if (least === undefined || seen.blockNumber < least) unread.set(address, seen.blockNumber);
    }
    const due: Array<{ scan: AddressScan; row: DepositScan }> = [];
    for (const [address, scan] of this.scans) {
      const held = unread.get(address);
      const to = [scan.next - 1n, settled, ...(held === undefined ? [] : [held - 1n])].reduce((a, b) => (b < a ? b : a));
      if (to < scan.from) continue;
      const { saved } = scan;
      if (saved && (to < saved.to || (scan.from === saved.from && to - saved.to < SCAN_SAVE_EVERY_BLOCKS))) continue;
      due.push({ scan, row: { address: getAddress(address), scannedFrom: scan.from, scannedFromTime: scan.fromTime, scannedTo: to } });
    }
    if (transfers.length === 0 && due.length === 0) return;
    await this.inbound.save(
      this.options.chainId,
      transfers.map(([, seen]) => ({ ...seen, txHash: seen.txHash as Hex, from: getAddress(seen.from) })),
      due.map(({ row }) => row),
    );
    for (const [key] of transfers) this.storedKeys.add(key);
    for (const { scan, row } of due) scan.saved = { from: row.scannedFrom, to: row.scannedTo };
  }

  drainFinalized(): FinalizedInbound[] {
    const ready = [...this.observed.entries()]
      .filter(([key, observed]) => {
        if (!observed.inReceipt) return false;
        if (observed.confirmations < this.minConfirmations) return false;
        return !this.finalizedEmitted.has(key);
      })
      .sort((a, b) => compareObserved(a[1], b[1]));
    return ready.map(([, observed]) => ({
      address: getAddress(observed.address),
      transfer: toTransfer(observed),
      blockNumber: observed.blockNumber,
      logIndex: observed.logIndex,
    }));
  }

  observedInbound(): FinalizedInbound[] {
    return [...this.observed.values()]
      .filter((observed) => observed.inReceipt)
      .sort(compareObserved)
      .map((observed) => ({
        address: getAddress(observed.address),
        transfer: toTransfer(observed),
        blockNumber: observed.blockNumber,
        logIndex: observed.logIndex,
      }));
  }

  undeliveredInbound(): ChainWatcherCursor[] {
    return [...this.observed.entries()]
      .filter(([key]) => !this.finalizedEmitted.has(key))
      .sort((a, b) => compareObserved(a[1], b[1]))
      .map(([, observed]) => ({ blockNumber: observed.blockNumber.toString(), txHash: observed.txHash, logIndex: observed.logIndex }));
  }

  markFinalizedEmitted(address: string): void {
    const addr = address.toLowerCase();
    const pending = [...this.observed.entries()]
      .filter(([key, observed]) => {
        if (observed.address.toLowerCase() !== addr) return false;
        if (this.finalizedEmitted.has(key)) return false;
        if (!observed.inReceipt) return false;
        return observed.confirmations >= this.minConfirmations;
      })
      .sort((a, b) => compareObserved(a[1], b[1]));
    const first = pending[0];
    if (!first) return;
    this.finalizedEmitted.add(first[0]);
  }

  resetScan(fromBlock = 0n): void {
    this.scanStart = fromBlock;
    this.scans.clear();
    this.storedKeys.clear();
    this.loadedAddresses.clear();
    this.observed.clear();
    this.finalizedEmitted.clear();
  }

  private record(input: {
    address: Address;
    txHash: Hex;
    from: Address;
    assetId: string;
    amount: Amount;
    blockNumber: bigint;
    logIndex: number;
  }): void {
    const key = observationKey(input.address, input.txHash, input.logIndex);
    const confirmations = Number(this.tip - input.blockNumber + 1n);
    const next: ObservedInbound = {
      address: getAddress(input.address),
      txHash: input.txHash,
      from: getAddress(input.from),
      assetId: input.assetId,
      amount: input.amount,
      confirmations: confirmations < 0 ? 0 : confirmations,
      blockNumber: input.blockNumber,
      logIndex: input.logIndex,
      inReceipt: false,
    };
    this.observed.set(key, next);
  }

  private async scanNative(entries: readonly AddressBookEntry[], fromBlock: bigint, toBlock: bigint): Promise<void> {
    const native = new Map(
      entries.flatMap((entry) => {
        const asset = this.assets.get(entry.assetId);
        return asset?.kind === 'native' ? [[entry.address.toLowerCase(), asset] as const] : [];
      }),
    );
    if (native.size === 0) return;

    for (let first = fromBlock; first <= toBlock; first += BigInt(SCAN_PARALLEL_READS)) {
      const numbers = Array.from({ length: SCAN_PARALLEL_READS }, (_, i) => first + BigInt(i)).filter((n) => n <= toBlock);
      const blocks = await Promise.all(numbers.map((blockNumber) => this.public.getBlock({ blockNumber, includeTransactions: true })));
      for (const block of blocks) {
        for (const tx of block.transactions) {
          if (typeof tx === 'string' || !tx.to || tx.value === 0n) continue;
          const asset = native.get(tx.to.toLowerCase());
          if (!asset) continue;
          this.record({
            address: getAddress(tx.to),
            txHash: tx.hash,
            from: tx.from,
            assetId: asset.assetId,
            amount: fromChainUnits(tx.value, asset.decimals),
            blockNumber: block.number,
            logIndex: typeof tx.transactionIndex === 'number' ? tx.transactionIndex : 0,
          });
        }
      }
    }
  }

  private async scanErc20(entries: readonly AddressBookEntry[], fromBlock: bigint, toBlock: bigint): Promise<void> {
    for (const asset of this.assets.values()) {
      if (asset.kind !== 'erc20') continue;
      const watched = entries.filter((entry) => entry.assetId === asset.assetId).map((entry) => entry.address);
      const logs = [];
      for (let i = 0; i < watched.length; i += LOG_FILTER_ADDRESSES) {
        const to = watched.slice(i, i + LOG_FILTER_ADDRESSES);
        logs.push(
          ...(await this.public.getLogs({ address: asset.address, event: ERC20_TRANSFER_EVENT, args: { to }, fromBlock, toBlock })),
        );
      }

      for (const log of logs) {
        const toTopic = log.topics[2];
        const fromTopic = log.topics[1];
        if (!toTopic || !fromTopic || !log.transactionHash) continue;
        if (log.topics[0]?.toLowerCase() !== ERC20_TRANSFER_TOPIC.toLowerCase()) continue;

        const to = getAddress(`0x${toTopic.slice(26)}`);
        const entry = this.byAddress.get(to.toLowerCase());
        if (!entry || entry.assetId !== asset.assetId) continue;

        const from = getAddress(`0x${fromTopic.slice(26)}`);
        const value = log.data && log.data !== '0x' ? BigInt(log.data) : 0n;
        if (value <= 0n) continue;

        this.record({
          address: to,
          txHash: log.transactionHash,
          from,
          assetId: asset.assetId,
          amount: fromChainUnits(value, asset.decimals),
          blockNumber: log.blockNumber ?? 0n,
          logIndex: typeof log.logIndex === 'number' ? log.logIndex : 0,
        });
      }
    }
  }

  private async recomputeConfirmations(): Promise<void> {
    for (const [key, observed] of [...this.observed.entries()]) {
      const receipt = await this.receiptFor(observed.txHash as Hex);
      if (!receipt || !this.transferStillInReceipt(observed, receipt)) {
        this.observed.set(key, { ...observed, inReceipt: false, confirmations: 0 });
        continue;
      }
      const blockNumber = typeof receipt.blockNumber === 'bigint' ? receipt.blockNumber : observed.blockNumber;
      const confirmations = Number(this.tip - blockNumber + 1n);
      // A reorg can move a native transfer to another place in its block. It is still the one transfer, so it keeps one entry.
      const native = this.assets.get(observed.assetId)?.kind === 'native';
      const logIndex = native && typeof receipt.transactionIndex === 'number' ? receipt.transactionIndex : observed.logIndex;
      const placed = observationKey(observed.address, observed.txHash, logIndex);
      if (placed !== key) {
        this.observed.delete(key);
        if (this.finalizedEmitted.has(key)) this.finalizedEmitted.add(placed);
      }
      this.observed.set(placed, {
        ...observed,
        blockNumber,
        logIndex,
        inReceipt: true,
        confirmations: confirmations < 0 ? 0 : confirmations,
      });
    }
  }

  private async receiptFor(txHash: Hex): Promise<Awaited<ReturnType<PublicClient['getTransactionReceipt']>> | null> {
    try {
      return (await this.public.getTransactionReceipt({ hash: txHash })) ?? null;
    } catch {
      return null;
    }
  }

  private transferStillInReceipt(observed: ObservedInbound, receipt: Awaited<ReturnType<PublicClient['getTransactionReceipt']>>): boolean {
    if (receipt.status !== 'success') return false;
    if (receipt.transactionHash.toLowerCase() !== observed.txHash.toLowerCase()) return false;
    const asset = this.assets.get(observed.assetId);
    if (!asset) return false;
    if (asset.kind === 'native') {
      if (receipt.to && getAddress(receipt.to).toLowerCase() !== observed.address.toLowerCase()) return false;
      return true;
    }
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== asset.address.toLowerCase()) continue;
      if (log.logIndex !== observed.logIndex) continue;
      if (!log.transactionHash || log.transactionHash.toLowerCase() !== observed.txHash.toLowerCase()) continue;
      if (log.topics[0]?.toLowerCase() !== ERC20_TRANSFER_TOPIC.toLowerCase()) continue;
      const toTopic = log.topics[2];
      const fromTopic = log.topics[1];
      if (!toTopic || !fromTopic) continue;
      const to = getAddress(`0x${toTopic.slice(26)}`);
      if (to.toLowerCase() !== observed.address.toLowerCase()) continue;
      const from = getAddress(`0x${fromTopic.slice(26)}`);
      if (from.toLowerCase() !== observed.from.toLowerCase()) continue;
      const value = log.data && log.data !== '0x' ? BigInt(log.data) : 0n;
      if (fromChainUnits(value, asset.decimals) !== observed.amount) continue;
      return true;
    }
    return false;
  }
}

function observationKey(address: string, txHash: string, logIndex: number): string {
  return `${address.toLowerCase()}:${txHash.toLowerCase()}:${logIndex}`;
}

function compareObserved(a: ObservedInbound, b: ObservedInbound): number {
  if (a.blockNumber < b.blockNumber) return -1;
  if (a.blockNumber > b.blockNumber) return 1;
  if (a.logIndex !== b.logIndex) return a.logIndex < b.logIndex ? -1 : 1;
  if (a.txHash.toLowerCase() === b.txHash.toLowerCase()) return 0;
  return a.txHash.toLowerCase() < b.txHash.toLowerCase() ? -1 : 1;
}

function toTransfer(observed: ObservedInbound): ConfirmedTransfer {
  return {
    txHash: observed.txHash,
    from: observed.from,
    assetId: observed.assetId,
    amount: observed.amount,
    confirmations: observed.confirmations,
  };
}

export function stableDepositIndex(paymentId: string, assetId: string): number {
  const digest = keccak256(toBytes(`${paymentId}:${assetId}`));
  return Number(BigInt(digest) & 0x7fff_ffffn);
}

function redactRpc(url: string): string {
  try {
    const u = new URL(url);
    if (u.password) u.password = '***';
    if (u.username) u.username = '***';
    if (u.pathname.split('/').filter(Boolean).length > 0) {
      u.pathname = '/***';
    }
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch {
    return '(rpc)';
  }
}
