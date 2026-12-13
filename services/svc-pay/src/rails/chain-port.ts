import { formatAmount, type Amount } from '@intafaced/ledger-client';
import { MemoryBroadcastStore, type KeyClosed } from './broadcast-store.js';
import { BroadcastClosedError } from './durable-broadcast.js';

export interface RevertedSend {
  readonly reverted: true;
  readonly depth: number;
}

export type SendDepth = number | RevertedSend | null;

export interface ConfirmedTransfer {
  readonly txHash: string;
  readonly from: string;
  readonly assetId: string;
  readonly amount: Amount;
  readonly confirmations: number;
}

type CreditInput = { address: string; assetId: string; amount: Amount; from?: string; confirmations?: number; txHash?: string };

export interface ChainSendRequest {
  readonly to: string;
  readonly assetId: string;
  readonly amount: Amount;
  readonly idempotencyKey: string;
}

export type ChainPosture = 'live' | 'sandbox' | 'absent';

export interface CryptoChainPort {
  readonly posture: ChainPosture;
  readonly description: string;
  acceptanceAddress(paymentId: string, assetId: string): Promise<string>;
  watchAddress(paymentId: string, assetId: string, address: string): Promise<string>;
  inboundTransfer(address: string): Promise<ConfirmedTransfer | null>;
  inboundTransfers(address: string): Promise<readonly ConfirmedTransfer[]>;
  send(request: ChainSendRequest): Promise<{ txHash: string }>;
  lookupSend(idempotencyKey: string): Promise<ChainSendLookup>;
  peekSend(idempotencyKey: string): Promise<ChainSendPeek>;
  sendDepth(idempotencyKey: string): Promise<SendDepth>;
  ping(): Promise<void>;
}

export type ChainSendLookup =
  | { readonly state: 'sent'; readonly txHash: string; readonly amount: Amount | null; readonly assetId: string | null }
  | { readonly state: 'not_sent'; readonly closed: KeyClosed }
  | { readonly state: 'unknown' };

export type ChainSendPeek =
  | { readonly state: 'sent'; readonly txHash: string; readonly amount: Amount | null; readonly assetId: string | null }
  | { readonly state: 'unknown' }
  | { readonly state: 'none' };

export interface MemoryChainPace {
  readonly sendDelayMs?: number;
  readonly refuseAmount?: Amount;
  readonly blockMs?: number;
}

export class ChainSendRefusedError extends Error {
  readonly code = 'chain.send_refused';

  constructor(reason: string) {
    super(`The chain refused the send before broadcast: ${reason}`);
    this.name = 'ChainSendRefusedError';
  }
}

export class MemoryChain implements CryptoChainPort {
  constructor(private readonly pace: MemoryChainPace = {}) {}

  readonly posture = 'sandbox' as const;
  readonly description = 'in-memory reference chain (MemoryChain) — no transaction reaches any chain';

  private readonly transfers = new Map<string, ConfirmedTransfer[]>();
  private readonly sent = new Map<string, { txHash: string }>();
  private readonly answeredAt = new Map<string, number>();
  private readonly depthSet = new Map<string, Exclude<SendDepth, null>>();
  private readonly outbound: Array<ChainSendRequest & { txHash: string }> = [];
  private readonly keys = new MemoryBroadcastStore();
  private nonce = 0;
  private broadcastError: Error | null = null;
  private callError: Error | null = null;

  async acceptanceAddress(paymentId: string, assetId: string): Promise<string> {
    this.takeCallError();
    return `addr_${assetId.toLowerCase()}_${paymentId}`;
  }

  async watchAddress(_paymentId: string, _assetId: string, address: string): Promise<string> {
    this.takeCallError();
    return address;
  }

  async inboundTransfer(address: string): Promise<ConfirmedTransfer | null> {
    this.takeCallError();
    return this.transfers.get(address)?.[0] ?? null;
  }

  async inboundTransfers(address: string): Promise<readonly ConfirmedTransfer[]> {
    this.takeCallError();
    return [...(this.transfers.get(address) ?? [])];
  }

  async lookupSend(idempotencyKey: string): Promise<ChainSendLookup> {
    const hit = this.outbound.find((row) => row.idempotencyKey === idempotencyKey);
    if (!hit) {
      const closed = await this.keys.close(idempotencyKey);
      if (closed === 'held') throw new Error(`MemoryChain: key ${idempotencyKey} is held with no send recorded`);
      return { state: 'not_sent', closed };
    }
    return { state: 'sent', txHash: hit.txHash, amount: hit.amount, assetId: hit.assetId };
  }

  async peekSend(idempotencyKey: string): Promise<ChainSendPeek> {
    const hit = this.outbound.find((row) => row.idempotencyKey === idempotencyKey);
    if (!hit) return { state: 'none' };
    return { state: 'sent', txHash: hit.txHash, amount: hit.amount, assetId: hit.assetId };
  }

  async ping(): Promise<void> {
    this.takeCallError();
  }

  async send(request: ChainSendRequest): Promise<{ txHash: string }> {
    const existing = this.sent.get(request.idempotencyKey);
    if (existing) return existing;
    if (this.keys.isClosed(request.idempotencyKey)) throw new BroadcastClosedError(request.idempotencyKey);

    this.takeCallError();

    if (this.broadcastError) {
      const err = this.broadcastError;
      this.broadcastError = null;
      throw err;
    }

    if (this.pace.refuseAmount !== undefined && request.amount === this.pace.refuseAmount) {
      throw new ChainSendRefusedError(`TEST: the in-memory chain refuses every send of ${formatAmount(request.amount)}`);
    }

    const txHash = `0xout${(++this.nonce).toString(16).padStart(8, '0')}`;
    this.sent.set(request.idempotencyKey, { txHash });
    this.outbound.push({ ...request, txHash });
    if (this.pace.sendDelayMs) await new Promise((resolve) => setTimeout(resolve, this.pace.sendDelayMs));
    this.answeredAt.set(request.idempotencyKey, Date.now());
    return { txHash };
  }

  async sendDepth(idempotencyKey: string): Promise<SendDepth> {
    this.takeCallError();
    if (!this.sent.has(idempotencyKey)) return null;
    const set = this.depthSet.get(idempotencyKey);
    if (set !== undefined) return set;
    const answered = this.answeredAt.get(idempotencyKey);
    if (answered === undefined) return 0;
    if (!this.pace.blockMs) return Number.MAX_SAFE_INTEGER;
    return Math.floor((Date.now() - answered) / this.pace.blockMs);
  }

  credit(input: CreditInput): void {
    this.transfers.set(input.address, [this.transferOf(input)]);
  }

  creditAnother(input: CreditInput & { txHash: string }): void {
    const transfer = this.transferOf(input);
    const known = this.transfers.get(input.address) ?? [];
    const at = known.findIndex((t) => t.txHash === transfer.txHash);
    this.transfers.set(input.address, at === -1 ? [...known, transfer] : known.map((t, i) => (i === at ? transfer : t)));
  }

  setConfirmations(address: string, confirmations: number, txHash?: string): void {
    const existing = this.transfers.get(address);
    if (existing) {
      this.transfers.set(
        address,
        existing.map((t) => (txHash === undefined || t.txHash === txHash ? { ...t, confirmations } : t)),
      );
    }
  }

  private transferOf(input: CreditInput): ConfirmedTransfer {
    return {
      txHash: input.txHash ?? `0xin${(++this.nonce).toString(16).padStart(8, '0')}`,
      from: input.from ?? '0xpayer',
      assetId: input.assetId,
      amount: input.amount,
      confirmations: input.confirmations ?? 12,
    };
  }

  setSendDepth(idempotencyKey: string, depth: Exclude<SendDepth, null>): void {
    this.depthSet.set(idempotencyKey, depth);
  }

  failNextBroadcast(error = new Error('chain rpc unavailable')): void {
    this.broadcastError = error;
  }

  failNextCall(error = new Error('chain rpc unavailable')): void {
    this.callError = error;
  }

  outboundTransfers(): ReadonlyArray<ChainSendRequest & { txHash: string }> {
    return this.outbound;
  }

  totalSent(assetId: string): string {
    return formatAmount(this.outbound.filter((o) => o.assetId === assetId).reduce((acc, o) => acc + o.amount, 0n));
  }

  reset(): void {
    this.transfers.clear();
    this.sent.clear();
    this.answeredAt.clear();
    this.depthSet.clear();
    this.outbound.length = 0;
    this.keys.reset();
    this.broadcastError = null;
    this.callError = null;
    this.nonce = 0;
  }

  private takeCallError(): void {
    if (!this.callError) return;
    const err = this.callError;
    this.callError = null;
    throw err;
  }
}

export class ChainNotConfiguredError extends Error {
  readonly code = 'pay.chain_not_configured';

  constructor(operation: string) {
    super(
      `NO CHAIN IS CONFIGURED — refusing to ${operation}.\n\n` +
        `\`crypto-native\` is registered but has no chain behind it. §13 lists the chain watcher as ` +
        `the socket this rail plugs into, and until something implements \`CryptoChainPort\` against a ` +
        `real node, this rail cannot move value.\n\n` +
        `THIS IS A REFUSAL ON PURPOSE. The in-memory reference chain would have answered this call ` +
        `successfully and handed back a transaction hash that is not a transaction. A withdrawal ` +
        `settled against that reports \`sent\`, and the user has been told their money moved.\n\n` +
        `TO MAKE THIS RAIL REAL, the owner must obtain and supply:\n` +
        `  1. A chain node or RPC provider endpoint per supported chain, with archive access deep ` +
        `enough to serve the confirmation depth in PAY_MIN_CONFIRMATIONS.\n` +
        `  2. Custody of the signing keys for outbound transfers, and a signing service that will ` +
        `not broadcast the same business key twice (see ChainSendRequest.idempotencyKey — a repeated ` +
        `broadcast is money that is not coming back).\n` +
        `  3. Deterministic acceptance-address derivation per (payment, asset), so a retry never ` +
        `hands a payer a second address.\n` +
        `  4. A chain watcher that signs its deliveries with PAY_CRYPTO_WEBHOOK_SECRET.\n\n` +
        `None of that is an engineering decision this service can make for itself, which is why the ` +
        `honest state until then is a loud failure rather than a quiet simulation.`,
    );
    this.name = 'ChainNotConfiguredError';
  }
}

export class UnconfiguredChain implements CryptoChainPort {
  readonly posture = 'absent' as const;
  readonly description = 'NO CHAIN CONFIGURED — every call refuses; crypto-native cannot move value';

  async acceptanceAddress(): Promise<string> {
    throw new ChainNotConfiguredError('derive an acceptance address');
  }

  async watchAddress(): Promise<string> {
    throw new ChainNotConfiguredError('watch a receiving address');
  }

  async inboundTransfers(): Promise<readonly ConfirmedTransfer[]> {
    throw new ChainNotConfiguredError('read inbound transfers');
  }

  async inboundTransfer(): Promise<ConfirmedTransfer | null> {
    throw new ChainNotConfiguredError('read an inbound transfer');
  }

  async send(): Promise<{ txHash: string }> {
    throw new ChainNotConfiguredError('broadcast an outbound transfer');
  }

  async lookupSend(): Promise<ChainSendLookup> {
    throw new ChainNotConfiguredError('look up an outbound transfer');
  }

  async peekSend(): Promise<ChainSendPeek> {
    throw new ChainNotConfiguredError('look up an outbound transfer');
  }

  async sendDepth(): Promise<SendDepth> {
    throw new ChainNotConfiguredError('read the depth of an outbound transfer');
  }

  async ping(): Promise<void> {
    throw new ChainNotConfiguredError('probe the chain');
  }
}
