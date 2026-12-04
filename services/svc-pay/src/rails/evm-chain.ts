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

/**
 * LIVE EVM implementation of `CryptoChainPort`.
 *
 * This is what turns `crypto-native` from a sandbox into a rail that can move
 * value. `posture` is `'live'` — a returned txHash is look-up-able on the node
 * this port is pointed at. Pointing it at anvil makes the rail live against a
 * local chain; pointing it at a public RPC makes it live against that chain.
 * The code does not invent a production network decision; the operator does, by
 * supplying `PAY_CRYPTO_RPC_URL` + `PAY_CRYPTO_CHAIN_ID`.
 *
 * Acceptance addresses come from an injected `DepositAddressSource` (no seed phrase in settings). The testnet source derives at
 * path `m/44'/60'/0'/<high>/<low>`, where `high` and `low` are the two 31-bit
 * halves (bits 31-61 and 0-30) of keccak256(`${paymentId}:${assetId}`). The
 * address is a pure function of the payment, so a restart gives the same one.
 * To recover funds by hand, recompute that path from the payment id and asset.
 * Occupancy is still process-local, so a clash between two payments in one
 * process (about 2^-62 per pair) refuses rather than walking to another index.
 *
 * Outbound sends are signed by an injected `EvmSigner` (no key in settings) and
 * journalled in the `BroadcastStore`, so a retried business key never broadcasts twice.
 */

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

export interface EvmLiveChainOptions {
  readonly rpcUrl: string;
  readonly chainId: number;
  readonly chainName?: string;
  /**
   * Hands out per-payment acceptance addresses. The seed phrase lives behind this interface, never in settings. `null` is
   * a watch-only chain (custody layer off): it watches a business's own wallet and refuses every address of ours with
   * `pay.deposit_source_unset`.
   */
  readonly deposits: DepositAddressSource | null;
  /** Durable deposit address assignment journal. Defaults to single-process MemoryDepositAddressStore in tests/dev. */
  readonly depositAddresses?: DepositAddressStore;
  /**
   * Signs outbound payouts/refunds. The key lives behind this interface, never in settings. `null` is a watch-only chain
   * (custody layer off): every send refuses with `pay.signer_unset` before anything is claimed or signed.
   */
  readonly signer: EvmSigner | null;
  readonly assets: ReadonlyMap<string, EvmAsset>;
  readonly broadcasts: BroadcastStore;
  /** How deep a transfer must be before we report it as finalized. Owner-published — never invent 6. */
  readonly minConfirmations: number;
  readonly requestTimeoutMs?: number;
}

export interface FinalizedInbound {
  readonly address: string;
  readonly transfer: ConfirmedTransfer;
  /** Block the inbound landed in — watcher cursor, not money. */
  readonly blockNumber: bigint;
  /** EVM log index, or transaction index for native value transfers. */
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

interface ObservedInbound extends ConfirmedTransfer {
  readonly address: Address;
  readonly blockNumber: bigint;
  readonly logIndex: number;
  /** True only after this refresh re-read a receipt that still contains the transfer. */
  readonly inReceipt: boolean;
}

/**
 * The outbound transaction was included, and the receipt is not a success.
 * The hash may already be in the broadcast journal — it left this process —
 * but `send` must not hand it back as a completed transfer.
 */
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
  /** One row per address + tx + log. An address holds every inbound. */
  private readonly observed = new Map<string, ObservedInbound>();
  /** Observation keys already handed to the watcher after webhook 2xx/202. */
  private readonly finalizedEmitted = new Set<string>();

  private scanCursor = 0n;
  private tip = 0n;
  private started = false;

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

  /** A watch-only chain (custody layer off) has no signer: every send refuses here, typed, before any claim. */
  private requireSigner(): { readonly signer: EvmSigner; readonly wallet: WalletClient } {
    if (!this.signer || !this.wallet) {
      throw new SignerUnsetError('this chain is watch-only (custody layer off): it sends nothing.');
    }
    return { signer: this.signer, wallet: this.wallet };
  }

  /** A watch-only chain (custody layer off) has no deposit source: no address of ours is handed out, restored or imported. */
  private requireDeposits(): DepositAddressSource {
    if (!this.deposits) {
      throw new DepositSourceUnsetError('this chain is watch-only (custody layer off): it hands out no address of ours.');
    }
    return this.deposits;
  }

  /** Chain id only. Not `refresh()` — that scans blocks. */
  async ping(): Promise<void> {
    const id = await this.public.getChainId();
    if (id !== this.options.chainId) {
      throw new Error(`chain id ${id} does not match configured ${this.options.chainId}`);
    }
  }

  async getDepositAssignment(paymentId: string, assetId: string): Promise<DepositAddressRecord | null> {
    return this.depositAddresses.get(this.options.chainId, paymentId, assetId);
  }

  /**
   * Import a verified original deposit address assignment (for example from a prior
   * verified derivation log) into the durable journal. Refuses unless this source
   * actually derives `address` at `(derivationIndex, derivationPath)`.
   */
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

  /**
   * Mark an unverifiable historical deposit assignment as unavailable so no new call
   * guesses its derivation index from a hash. If an open payment already handed out a
   * recorded address, reserving it here prevents collisions while keeping open payment
   * identity intact.
   */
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

  /**
   * Restore a pre-journal open payment that already recorded an acceptance address (`payments.rail_ref`).
   *
   * If the journal already holds an assigned row, it must match `recordedAddress` and is re-watched.
   * If no journal row exists yet and `recordedAddress` matches the source's primary derivation at
   * `offset = 0` (and passes source verification when supported), it is verifiably original and is
   * journalled as `assigned` so subsequent `acceptanceAddress` / `CryptoNativeAdapter.authorize` polls
   * continue seamlessly. Only a real mismatch (such as an older unproven collision walk) is marked
   * `unavailable` while keeping its watch and collision reservation intact until verified import.
   */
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

  /**
   * A business's own receiving address, watched for one payment. Not derived here and not ours: `index` is -1, and no
   * send ever names it. Two payments are never given one address (svc-pay's address book refuses it), so a collision
   * here is a bug and refuses.
   */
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
    await this.refresh();
    const addr = getAddress(address).toLowerCase();
    return [...this.observed.values()]
      .filter((observed) => observed.address.toLowerCase() === addr && observed.inReceipt)
      .sort(compareObserved)
      .map(toTransfer);
  }

  async lookupSend(idempotencyKey: string): Promise<ChainSendLookup> {
    const hash = await this.broadcasts.get(idempotencyKey);
    if (hash) return { state: 'sent', txHash: hash, amount: null, assetId: null };
    // Signed bytes are journalled before the broadcast RPC. No hash yet means
    // the send may already have left. That is not proof it did not.
    if (await this.broadcasts.hasSigned(idempotencyKey)) return { state: 'unknown' };
    // A caller reverses the hold on `not_sent` (PayoutQuery.tla, NeverPaidTwice), so the answer closes the key: closed,
    // no send ever leaves under it (one still signing fails at putSigned); held, a send journalled signed bytes and may
    // have left.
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

  /**
   * The depth of the send journalled under this key: the block that mined it and every block since. No hash journalled, no
   * receipt yet, or a node that does not answer is `null` or 0, never a guess. A reverted receipt never counts as confirmed:
   * it reads `{ reverted: true, depth }`, so the caller can give the hold back once the revert itself is deep enough.
   */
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
    // Class M / DIRECTION §3.1: shape-check BEFORE claim → sign → putSigned →
    // sendRaw → put hash → wait. isAddress after claim left a permanent
    // __pending__ poison on a bad `to`. Signed bytes land before any broadcast
    // RPC so crash-resume rebroadcasts the identical payload (not a second spend).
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

    // Owner depth, not viem's one-block default. A non-success receipt is a refusal.
    const receipt = await this.public.waitForTransactionReceipt({
      hash: stored as Hex,
      confirmations: this.minConfirmations,
    });
    if (receipt.status !== 'success') {
      throw new EvmSendRevertedError(stored, receipt.status);
    }
    return { txHash: stored };
  }

  /**
   * Advance the tip and index new inbound transfers to watched addresses.
   *
   * Safe to call from `inboundTransfer` and from the watcher loop.
   */
  async refresh(): Promise<void> {
    this.tip = await this.public.getBlockNumber();
    if (!this.started) {
      const lookback = 2_000n;
      this.scanCursor = this.tip > lookback ? this.tip - lookback : 0n;
      this.started = true;
    }

    // An empty watch set must not move the cursor to tip+1. The first refresh
    // after a restart often runs before open payments are registered again;
    // jumping the cursor would discard the lookback and skip native deposits
    // already mined. The cursor stays at the lookback until a later refresh
    // has addresses and scans those blocks.
    if (this.byAddress.size === 0) {
      await this.recomputeConfirmations();
      return;
    }

    // Keep the original range until every native block and configured token
    // scan succeeds. A failed later RPC must retry earlier observations with
    // their same transaction/log identity rather than discard the whole range.
    const fromBlock = this.scanCursor;
    const toBlock = this.tip;

    for (let blockNumber = fromBlock; blockNumber <= toBlock; blockNumber += 1n) {
      const block = await this.public.getBlock({ blockNumber, includeTransactions: true });
      // Read the watch set for this block. acceptanceAddress may add an address
      // during the awaited getBlock; a snapshot taken before the walk would
      // miss it on every block still ahead while the cursor still advances.
      for (const tx of block.transactions) {
        if (typeof tx === 'string') continue;
        if (!tx.to) continue;
        const to = tx.to.toLowerCase();
        const entry = this.byAddress.get(to);
        if (!entry) continue;
        const asset = this.assets.get(entry.assetId);
        if (!asset || asset.kind !== 'native') continue;
        if (tx.value === 0n) continue;

        this.record({
          address: getAddress(tx.to),
          txHash: tx.hash,
          from: tx.from,
          assetId: entry.assetId,
          amount: fromChainUnits(tx.value, asset.decimals),
          blockNumber: block.number,
          logIndex: typeof tx.transactionIndex === 'number' ? tx.transactionIndex : 0,
        });
      }
    }

    await this.scanErc20(fromBlock, toBlock);
    await this.recomputeConfirmations();
    if (fromBlock <= toBlock) this.scanCursor = toBlock + 1n;
  }

  /**
   * Transfers that have reached `minConfirmations` and have not yet been
   * successfully delivered by the watcher. **Does not mark** — call
   * `markFinalizedEmitted` only after webhook 2xx/202 so a failed POST retries.
   *
   * Tip distance is not enough. An observation is omitted when this refresh
   * did not re-read a receipt that still contains the transfer.
   */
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

  /**
   * Every inbound whose transfer this refresh re-read in a receipt, finalized or not, delivered or not. The deposit record
   * follows these for confirmation progress; it moves no money. Same order as the watcher cursor.
   */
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

  /**
   * Every inbound seen and not yet delivered, in a receipt this refresh or not: the watcher's cursor never passes one. A
   * transfer whose receipt read failed this refresh is here though `drainFinalized` leaves it out.
   */
  undeliveredInbound(): ChainWatcherCursor[] {
    return [...this.observed.entries()]
      .filter(([key]) => !this.finalizedEmitted.has(key))
      .sort((a, b) => compareObserved(a[1], b[1]))
      .map(([, observed]) => ({ blockNumber: observed.blockNumber.toString(), txHash: observed.txHash, logIndex: observed.logIndex }));
  }

  /**
   * Record successful webhook delivery for one inbound at this address.
   *
   * The watcher calls this once per drained item, in cursor order. Each call
   * marks the earliest unmarked finalized inbound so a later log or a later
   * transaction to the same address is still drained.
   */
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

  /** Test helper — force the scan cursor (e.g. after anvil restart). */
  resetScan(fromBlock = 0n): void {
    this.scanCursor = fromBlock;
    this.started = true;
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
    // Same tx and same log updates that one row. A different log index is a
    // second inbound — its amount stays. A different txHash is recorded too.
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

  private async scanErc20(fromBlock: bigint, toBlock: bigint): Promise<void> {
    const erc20 = [...this.assets.values()].filter((a): a is Extract<EvmAsset, { kind: 'erc20' }> => a.kind === 'erc20');
    if (erc20.length === 0) return;
    // Nothing new since the cursor already passed the tip.
    if (fromBlock > toBlock) return;

    for (const asset of erc20) {
      const logs = await this.public.getLogs({
        address: asset.address,
        fromBlock,
        toBlock,
        events: [
          {
            type: 'event',
            name: 'Transfer',
            inputs: [
              { name: 'from', type: 'address', indexed: true },
              { name: 'to', type: 'address', indexed: true },
              { name: 'value', type: 'uint256', indexed: false },
            ],
          },
        ],
      });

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
        // A dropped or reverted transfer must not age in on tip distance.
        this.observed.set(key, { ...observed, inReceipt: false, confirmations: 0 });
        continue;
      }
      const blockNumber = typeof receipt.blockNumber === 'bigint' ? receipt.blockNumber : observed.blockNumber;
      const confirmations = Number(this.tip - blockNumber + 1n);
      this.observed.set(key, {
        ...observed,
        blockNumber,
        inReceipt: true,
        confirmations: confirmations < 0 ? 0 : confirmations,
      });
    }
  }

  private async receiptFor(txHash: Hex): Promise<Awaited<ReturnType<PublicClient['getTransactionReceipt']>> | null> {
    try {
      return (await this.public.getTransactionReceipt({ hash: txHash })) ?? null;
    } catch {
      // Missing receipt, or the node did not answer. This refresh has not
      // seen the transfer, so it must not count as confirmed.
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

/** Same order as the watcher cursor: block, log index, tx hash. */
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

/** Stable HD slot for a payment and asset. Process occupancy is tracked separately. */
export function stableDepositIndex(paymentId: string, assetId: string): number {
  const digest = keccak256(toBytes(`${paymentId}:${assetId}`));
  return Number(BigInt(digest) & 0x7fff_ffffn);
}

/**
 * Host stays so an operator can see which endpoint failed.
 * Userinfo, every path segment, and the query are blank: providers put the
 * key in the last segment (`/v2/<key>`), in a single segment (`/<key>`),
 * or in the query (`?apikey=`). This string is what `description` publishes.
 */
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
