import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import {
  ChainNotConfiguredError,
  ChainSendRefusedError,
  type ChainSendPeek,
  type ConfirmedTransfer,
  type CryptoChainPort,
  type SendDepth,
} from './chain-port.js';
import {
  railFailure,
  railHealthStaleReason,
  railRefusalIfBlocking,
  RAIL_HEALTH_MAX_STALENESS_MS,
  RAIL_MARKED_DOWN,
  RAIL_PROBE_FAILED,
  RAIL_RPC_UNSET,
  type PaymentIntent,
  type RailAdapter,
  type RailCapability,
  type RailCaptureOptions,
  type RailEvent,
  type RailHealth,
  type RailMode,
  type PayoutRailStatus,
  type RailProbeResult,
  type RailRefundOptions,
  type RailResult,
  type RailWebhookRequest,
  type SettlementInstruction,
} from './rail-adapter.js';
import { requireToleranceSeconds, signPayload, verifySignature } from './webhook-signature.js';
import { SignerUnsetError } from './evm-signer.js';

export interface CryptoNativeOptions {
  readonly chain: CryptoChainPort;
  readonly secret: string;
  readonly minConfirmations: number;
  readonly now?: () => Date;
  readonly toleranceSeconds: number;
}

export class CryptoNativeAdapter implements RailAdapter {
  readonly id = 'crypto-native';
  readonly capabilities: readonly RailCapability[] = ['authorize', 'capture', 'refund', 'payout', 'webhook'];
  readonly refundIsIdempotentByRefundId = true;
  readonly usesMerchantReceivingWallet = true;

  readonly mode: RailMode;

  private readonly chain: CryptoChainPort;
  private readonly minConfirmations: number;
  private readonly now: () => Date;
  private readonly toleranceSeconds: number;

  private readonly refunded = new Map<string, Amount>();
  private readonly completedRefundKeys = new Map<string, RailResult>();
  private refundSequence = 0;
  private lastContact: Date;
  private up = true;
  private probeDown: string | null = null;

  constructor(private readonly options: CryptoNativeOptions) {
    this.chain = options.chain;
    this.mode = options.chain.posture;
    if (!Number.isInteger(options.minConfirmations) || options.minConfirmations < 1) {
      throw new Error('minConfirmations is unset. Blank refuses — never 6. Owner must set a positive integer (6 is allowed if explicit).');
    }
    this.minConfirmations = options.minConfirmations;
    this.now = options.now ?? (() => new Date());
    this.toleranceSeconds = requireToleranceSeconds(options.toleranceSeconds);
    this.lastContact = this.now();
  }

  /**
   * An ABSENT chain is reported unhealthy, always.
   *
   * `isUsable` is what routing and the operator console read, and a rail whose
   * every call is going to throw must not appear on either as available. A
   * sandbox chain is reported healthy on purpose — it genuinely works, which is
   * what dev and CI need; `mode` is what stops it moving real money. Dev with
   * no RPC is that sandbox (`MemoryChain`). The standing reason is
   * `rail.rpc_unset` so the console is not a blank dash. It is not a block.
   *
   * `lastUpdate` is the last successful probe (or watcher refresh), not the
   * last payment. Older than {@link RAIL_HEALTH_MAX_STALENESS_MS} is unknown:
   * `healthy: false`, reason `rail.health_stale`, and money calls refuse.
   */
  health(): RailHealth {
    if (this.chain.posture === 'absent') {
      return { healthy: false, latencyMs: 0, lastUpdate: this.now(), reason: this.chain.description };
    }
    const ageMs = this.now().getTime() - this.lastContact.getTime();
    if (this.probeDown) {
      return { healthy: false, latencyMs: 40, lastUpdate: this.lastContact, reason: this.probeDown };
    }
    if (ageMs > RAIL_HEALTH_MAX_STALENESS_MS) {
      return { healthy: false, latencyMs: 40, lastUpdate: this.lastContact, reason: railHealthStaleReason(ageMs) };
    }
    if (!this.up) {
      return { healthy: false, latencyMs: 40, lastUpdate: this.lastContact, reason: RAIL_MARKED_DOWN };
    }
    if (this.chain.posture === 'sandbox') {
      return { healthy: true, latencyMs: 40, lastUpdate: this.lastContact, reason: RAIL_RPC_UNSET };
    }
    return { healthy: true, latencyMs: 40, lastUpdate: this.lastContact };
  }

  async probe(): Promise<RailProbeResult> {
    if (this.chain.posture === 'absent') return { ok: false, reason: RAIL_RPC_UNSET };
    if (!this.up) return { ok: false, reason: RAIL_MARKED_DOWN };
    try {
      await this.chain.ping();
      this.probeDown = null;
      this.lastContact = this.now();
      return { ok: true };
    } catch (err) {
      this.probeDown = err instanceof ChainNotConfiguredError ? RAIL_RPC_UNSET : RAIL_PROBE_FAILED;
      return { ok: false, reason: this.probeDown };
    }
  }

  noteAlive(): void {
    if (this.chain.posture === 'absent') return;
    this.probeDown = null;
    this.lastContact = this.now();
  }

  setHealthy(up: boolean): void {
    this.up = up;
  }

  reset(): void {
    this.refunded.clear();
    this.completedRefundKeys.clear();
    this.refundSequence = 0;
    this.up = true;
    this.probeDown = null;
    this.lastContact = this.now();
  }

  private blockMoney(amount: Amount, assetId: string, railRef = ''): RailResult | null {
    return railRefusalIfBlocking(this, { amount, assetId, railRef, at: this.now() });
  }

  async authorize(p: PaymentIntent): Promise<RailResult> {
    const blocked = this.blockMoney(p.amount, p.assetId);
    if (blocked) return blocked;
    this.lastContact = this.now();

    if (p.amount <= 0n) {
      return railFailure({
        railRef: '',
        amount: p.amount,
        assetId: p.assetId,
        failureCode: 'authorize.invalid_amount',
        failureReason: 'Authorization amount must be positive',
        at: this.now(),
      });
    }

    let address: string;
    let transfers: readonly ConfirmedTransfer[];
    try {
      address = p.receiveAt
        ? await this.chain.watchAddress(p.paymentId, p.assetId, p.receiveAt)
        : await this.chain.acceptanceAddress(p.paymentId, p.assetId);
      transfers = await this.chain.inboundTransfers(address);
    } catch (err) {
      return railFailure({
        railRef: '',
        amount: p.amount,
        assetId: p.assetId,
        failureCode: this.chainFailureCode(err, 'chain.unavailable'),
        failureReason: err instanceof Error ? err.message : String(err),
        at: this.now(),
      });
    }

    if (transfers.length === 0) {
      return {
        ok: true,
        railRef: address,
        status: 'pending',
        amount: p.amount,
        assetId: p.assetId,
        at: this.now(),
        raw: { address, awaiting: formatAmount(p.amount) },
      };
    }

    const inAsset = transfers.filter((t) => t.assetId === p.assetId);
    const strays = transfers
      .filter((t) => t.assetId !== p.assetId)
      .map((t) => ({ txHash: t.txHash, from: t.from, assetId: t.assetId, amount: formatAmount(t.amount) }));

    const transfer = transfers[0]!;
    if (transfer.assetId !== p.assetId) {
      return railFailure({
        railRef: address,
        amount: transfer.amount,
        assetId: transfer.assetId,
        failureCode: 'chain.wrong_asset',
        failureReason: `Expected ${p.assetId}, received ${transfer.assetId}`,
        at: this.now(),
        raw: { address, txHash: transfer.txHash, from: transfer.from, receivedAsset: transfer.assetId },
      });
    }

    const final = inAsset.filter((t) => t.confirmations >= this.minConfirmations);
    const received = final.reduce((sum, t) => sum + t.amount, 0n);

    if (received < p.amount) {
      const shallow = inAsset.filter((t) => t.confirmations < this.minConfirmations);
      const confirming = shallow.reduce((sum, t) => sum + t.amount, 0n);
      return {
        ok: true,
        railRef: address,
        status: 'pending',
        amount: received,
        assetId: p.assetId,
        at: this.now(),
        raw: {
          address,
          received: formatAmount(received),
          missing: formatAmount(p.amount - received),
          confirming: formatAmount(confirming),
          required: this.minConfirmations,
          ...(shallow.length > 0 ? { confirmations: Math.min(...shallow.map((t) => t.confirmations)) } : {}),
          transfers: inAsset.map((t) => ({
            txHash: t.txHash,
            from: t.from,
            amount: formatAmount(t.amount),
            confirmations: t.confirmations,
          })),
          ...(shallow.length === 1 && final.length === 0 ? { txHash: shallow[0]!.txHash } : {}),
          ...(strays.length > 0 ? { strays } : {}),
        },
      };
    }

    return {
      ok: true,
      railRef: address,
      status: 'authorized',
      amount: received,
      assetId: p.assetId,
      at: this.now(),
      raw: {
        address,
        txHash: final[0]!.txHash,
        from: final[0]!.from,
        confirmations: Math.min(...final.map((t) => t.confirmations)),
        ...(final.length > 1 ? { txHashes: final.map((t) => t.txHash) } : {}),
        ...(strays.length > 0 ? { strays } : {}),
      },
    };
  }

  async capture(ref: string, opts?: RailCaptureOptions): Promise<RailResult> {
    const blocked = this.blockMoney(0n, '', ref);
    if (blocked) return blocked;
    this.lastContact = this.now();

    let paid: PaidAt | null;
    try {
      paid = await this.paidAt(ref);
    } catch (err) {
      return railFailure({
        railRef: ref,
        amount: 0n,
        assetId: '',
        failureCode: this.chainFailureCode(err, 'chain.unavailable'),
        failureReason: err instanceof Error ? err.message : String(err),
        at: this.now(),
      });
    }

    if (!paid) {
      return railFailure({
        railRef: ref,
        amount: 0n,
        assetId: '',
        failureCode: 'rail.unknown_reference',
        failureReason: `No confirmed transfer at ${ref}`,
        at: this.now(),
      });
    }

    if (paid.final.length === 0) {
      const shallow = paid.shallow[0]!;
      return railFailure({
        railRef: ref,
        amount: shallow.amount,
        assetId: paid.assetId,
        failureCode: 'chain.insufficient_confirmations',
        failureReason: `${shallow.confirmations} confirmations, ${this.minConfirmations} required`,
        at: this.now(),
      });
    }

    const counted = countedUpTo(paid.final, opts?.authorized);
    return {
      ok: true,
      railRef: ref,
      status: 'captured',
      amount: counted.reduce((sum, t) => sum + t.amount, 0n),
      assetId: paid.assetId,
      at: this.now(),
      raw: {
        txHash: counted[0]!.txHash,
        confirmations: Math.min(...counted.map((t) => t.confirmations)),
        ...(counted.length > 1 ? { txHashes: counted.map((t) => t.txHash) } : {}),
      },
    };
  }

  refundIdempotencyKey(railRef: string, refundId: string): string {
    return `pay.refund:${railRef}:${refundId}`;
  }

  async queryRefund(idempotencyKey: string): Promise<PayoutRailStatus> {
    return this.queryPayout(idempotencyKey);
  }

  async refund(ref: string, amount: Amount, opts?: RailRefundOptions): Promise<RailResult> {
    const rawRefundId = opts?.refundId;
    if (rawRefundId !== undefined && rawRefundId.trim().length === 0) {
      return railFailure({
        railRef: ref,
        amount,
        assetId: opts?.assetId ?? '',
        failureCode: 'refund.invalid_id',
        failureReason: 'Refund id must not be blank',
        at: this.now(),
      });
    }
    const durableId = rawRefundId !== undefined ? rawRefundId : undefined;
    const durableKey = durableId !== undefined ? this.refundIdempotencyKey(ref, durableId) : null;
    let priorSigned = false;

    if (durableKey) {
      const replayed = this.completedRefundKeys.get(durableKey);
      if (replayed) {
        if (replayed.amount !== amount || (opts?.assetId !== undefined && opts.assetId !== '' && replayed.assetId !== opts.assetId)) {
          return railFailure({
            railRef: ref,
            amount,
            assetId: opts?.assetId ?? replayed.assetId,
            failureCode: 'refund.idempotency_conflict',
            failureReason: `Completed refund ${durableKey} disagrees with replay payload`,
            at: this.now(),
          });
        }
        return replayed;
      }

      let peek: ChainSendPeek;
      try {
        peek = await this.chain.peekSend(durableKey);
      } catch (err) {
        throw new RailOutcomeUnknownError(err);
      }

      if (peek.state === 'sent') {
        if (
          (peek.amount !== null && peek.amount !== amount) ||
          (peek.assetId !== null && opts?.assetId !== undefined && opts.assetId !== '' && peek.assetId !== opts.assetId)
        ) {
          return railFailure({
            railRef: ref,
            amount,
            assetId: opts?.assetId ?? peek.assetId ?? '',
            failureCode: 'refund.idempotency_conflict',
            failureReason: `Journalled refund send for ${durableKey} does not match request`,
            at: this.now(),
          });
        }
        let depth: SendDepth;
        try {
          depth = await this.chain.sendDepth(durableKey);
        } catch (err) {
          throw new RailOutcomeUnknownError(err);
        }
        if (typeof depth !== 'number' || depth < this.minConfirmations) {
          throw new RailOutcomeUnknownError(new Error(`Journalled refund send ${peek.txHash} is not yet final`));
        }
        const cached = this.completedRefundKeys.get(durableKey);
        if (cached) return cached;
        const already = this.refunded.get(ref) ?? 0n;
        const refundedTotal = already + amount;
        this.refunded.set(ref, refundedTotal);
        const ok: RailResult = {
          ok: true,
          railRef: ref,
          status: 'refunded',
          amount,
          assetId: peek.assetId ?? opts?.assetId ?? '',
          at: this.now(),
          raw: { txHash: peek.txHash, refundedTotal: formatAmount(refundedTotal), idempotencyKey: durableKey },
        };
        this.completedRefundKeys.set(durableKey, ok);
        return ok;
      }

      if (peek.state === 'unknown') {
        priorSigned = true;
      }
    }

    const refuse = (failure: RailResult): RailResult => {
      if (priorSigned) {
        throw new RailOutcomeUnknownError(
          new Error(`Refund ${durableKey} already has signed bytes journalled; cannot refuse with ${failure.failureCode}`),
        );
      }
      return failure;
    };

    const blocked = this.blockMoney(amount, opts?.assetId ?? '', ref);
    if (blocked) return refuse(blocked);
    this.lastContact = this.now();

    let paid: PaidAt | null;
    try {
      paid = await this.paidAt(ref);
    } catch (err) {
      throw new RailOutcomeUnknownError(err);
    }
    const capturedHashes = opts?.capturedTxHashes?.filter((h) => h.length > 0);
    let counted: readonly ConfirmedTransfer[];
    if (capturedHashes && capturedHashes.length > 0) {
      const wanted = new Set(capturedHashes);
      const matched = paid ? paid.final.filter((t) => wanted.has(t.txHash)) : [];
      const found = new Set(matched.map((t) => t.txHash));
      counted = [...wanted].every((h) => found.has(h)) ? matched : [];
    } else {
      counted = paid?.final ?? [];
    }
    const transfer = counted[0] ?? null;

    if (!transfer) {
      return refuse(
        railFailure({
          railRef: ref,
          amount,
          assetId: '',
          failureCode: 'rail.unknown_reference',
          failureReason: `No confirmed transfer at ${ref}`,
          at: this.now(),
        }),
      );
    }

    const senders = new Set(counted.map((t) => t.from?.trim() ?? ''));
    const payer = transfer.from?.trim() ?? '';
    if (!payer || senders.has('')) {
      return refuse(
        railFailure({
          railRef: ref,
          amount,
          assetId: transfer.assetId,
          failureCode: 'refund.destination_missing',
          failureReason: 'On-chain refund requires the payer address — no invented dest',
          at: this.now(),
        }),
      );
    }
    if (senders.size > 1) {
      return refuse(
        railFailure({
          railRef: ref,
          amount,
          assetId: transfer.assetId,
          failureCode: 'refund.destination_ambiguous',
          failureReason: `The payment arrived from ${senders.size} addresses; an on-chain refund has no single destination`,
          at: this.now(),
        }),
      );
    }

    if (opts?.assetId !== undefined && opts.assetId !== '' && opts.assetId !== transfer.assetId) {
      return refuse(
        railFailure({
          railRef: ref,
          amount,
          assetId: opts.assetId,
          failureCode: 'refund.asset_mismatch',
          failureReason: `Transfer at ${ref} is in ${transfer.assetId}, requested ${opts.assetId}`,
          at: this.now(),
        }),
      );
    }

    if (amount <= 0n) {
      return refuse(
        railFailure({
          railRef: ref,
          amount,
          assetId: transfer.assetId,
          failureCode: 'refund.invalid_amount',
          failureReason: 'Refund amount must be positive',
          at: this.now(),
        }),
      );
    }

    const already = this.refunded.get(ref) ?? 0n;
    const countedTotal = counted.reduce((sum, t) => sum + t.amount, 0n);
    const refundable = countedTotal - already;
    if (amount > refundable) {
      return refuse(
        railFailure({
          railRef: ref,
          amount,
          assetId: transfer.assetId,
          failureCode: 'refund.exceeds_captured',
          failureReason: `Refundable balance is ${formatAmount(refundable)}, requested ${formatAmount(amount)}`,
          at: this.now(),
        }),
      );
    }

    const usedSequenceFallback = !durableKey;
    const idempotencyKey = durableKey ?? this.refundIdempotencyKey(ref, String(++this.refundSequence));

    const prior = this.completedRefundKeys.get(idempotencyKey);
    if (prior) return prior;

    try {
      const { txHash } = await this.chain.send({
        to: payer,
        assetId: transfer.assetId,
        amount,
        idempotencyKey,
      });

      const cached = this.completedRefundKeys.get(idempotencyKey);
      if (cached) return cached;
      const current = this.refunded.get(ref) ?? 0n;
      const refundedTotal = current + amount;
      this.refunded.set(ref, refundedTotal);

      const ok: RailResult = {
        ok: true,
        railRef: ref,
        status: 'refunded',
        amount,
        assetId: transfer.assetId,
        at: this.now(),
        raw: { txHash, to: payer, refundedTotal: formatAmount(refundedTotal), idempotencyKey },
      };
      this.completedRefundKeys.set(idempotencyKey, ok);
      return ok;
    } catch (err) {
      if ((err instanceof ChainNotConfiguredError || err instanceof SignerUnsetError) && !priorSigned) {
        if (usedSequenceFallback) this.refundSequence--;
        return railFailure({
          railRef: ref,
          amount,
          assetId: transfer.assetId,
          failureCode: err instanceof SignerUnsetError ? err.code : 'chain.not_configured',
          failureReason: err.message,
          at: this.now(),
        });
      }
      throw new RailOutcomeUnknownError(err);
    }
  }

  payoutIdempotencyKey(s: SettlementInstruction): string {
    return `pay.payout:${s.settlementId}`;
  }

  async queryPayout(idempotencyKey: string): Promise<PayoutRailStatus> {
    try {
      const found = await this.chain.lookupSend(idempotencyKey);
      if (found.state === 'not_sent') return { status: 'not_sent' };
      if (found.state === 'unknown') return { status: 'unknown' };
      const depth = await this.chain.sendDepth(idempotencyKey);
      if (depth === null || depth === 0) return { status: 'unknown' };
      if (typeof depth === 'object') {
        return { status: 'reverted', railRef: found.txHash, depth: depth.depth, final: depth.depth >= this.minConfirmations };
      }
      if (depth < this.minConfirmations) return { status: 'unknown' };
      return { status: 'sent', railRef: found.txHash, amount: found.amount, assetId: found.assetId };
    } catch (err) {
      if (err instanceof ChainNotConfiguredError) return { status: 'unknown' };
      return { status: 'unknown' };
    }
  }

  async payoutDepth(s: SettlementInstruction): Promise<SendDepth> {
    try {
      return await this.chain.sendDepth(this.payoutIdempotencyKey(s));
    } catch {
      return null;
    }
  }

  async payout(s: SettlementInstruction): Promise<RailResult> {
    const blocked = this.blockMoney(s.amount, s.assetId);
    if (blocked) return blocked;
    this.lastContact = this.now();

    if (s.amount <= 0n) {
      return railFailure({
        railRef: '',
        amount: s.amount,
        assetId: s.assetId,
        failureCode: 'payout.invalid_amount',
        failureReason: 'Payout amount must be positive',
        at: this.now(),
      });
    }

    if (!s.destination.ref) {
      return railFailure({
        railRef: '',
        amount: s.amount,
        assetId: s.assetId,
        failureCode: 'payout.no_destination',
        failureReason: 'Settlement instruction carries no destination address',
        at: this.now(),
      });
    }

    try {
      const { txHash } = await this.chain.send({
        to: s.destination.ref,
        assetId: s.assetId,
        amount: s.amount,
        idempotencyKey: this.payoutIdempotencyKey(s),
      });

      return {
        ok: true,
        railRef: txHash,
        status: 'paid_out',
        amount: s.amount,
        assetId: s.assetId,
        at: this.now(),
        raw: { txHash, to: s.destination.ref, window: s.window },
      };
    } catch (err) {
      if (err instanceof ChainNotConfiguredError)
        return railFailure({
          railRef: '',
          amount: s.amount,
          assetId: s.assetId,
          failureCode: 'chain.not_configured',
          failureReason: err.message,
          at: this.now(),
        });
      if (err instanceof SignerUnsetError)
        return railFailure({
          railRef: '',
          amount: s.amount,
          assetId: s.assetId,
          failureCode: err.code,
          failureReason: err.message,
          at: this.now(),
        });
      if (err instanceof ChainSendRefusedError)
        return railFailure({
          railRef: '',
          amount: s.amount,
          assetId: s.assetId,
          failureCode: 'rail.refused',
          failureReason: err.message,
          at: this.now(),
        });
      throw new RailOutcomeUnknownError(err);
    }
  }

  verifyWebhook(req: RailWebhookRequest): RailEvent | null {
    const ok = verifySignature({
      body: req.body,
      signature: req.headers['x-chain-signature'],
      timestamp: req.headers['x-chain-timestamp'],
      secret: this.options.secret,
      toleranceSeconds: this.toleranceSeconds,
      now: this.now(),
    });
    if (!ok) return null;

    let body: unknown;
    try {
      body = JSON.parse(req.body);
    } catch {
      return null;
    }

    if (typeof body !== 'object' || body === null) return null;
    const b = body as Record<string, unknown>;

    const eventId = typeof b.id === 'string' ? b.id : null;
    const railRef = typeof b.ref === 'string' ? b.ref : null;
    const type = typeof b.type === 'string' ? b.type : null;
    if (!eventId || !railRef || !type) return null;
    if (!['authorized', 'captured', 'refunded', 'failed', 'payout.completed', 'chain.reorged'].includes(type)) return null;

    let amount: Amount | undefined;
    if (typeof b.amount === 'string') {
      try {
        amount = parseAmount(b.amount);
      } catch {
        return null;
      }
    } else if (b.amount !== undefined) {
      return null;
    }

    const occurredAt = typeof b.occurredAt === 'string' ? new Date(b.occurredAt) : new Date();
    if (Number.isNaN(occurredAt.getTime())) return null;

    const chain =
      typeof b.txHash === 'string' &&
      b.txHash &&
      Number.isInteger(b.logIndex) &&
      (b.logIndex as number) >= 0 &&
      Number.isInteger(b.confirmations) &&
      (b.confirmations as number) >= 0
        ? { txHash: b.txHash, logIndex: b.logIndex as number, confirmations: b.confirmations as number }
        : undefined;
    if (type === 'chain.reorged' && !chain) return null;

    return {
      railId: this.id,
      eventId,
      type: type as RailEvent['type'],
      railRef,
      amount,
      assetId: typeof b.assetId === 'string' ? b.assetId : undefined,
      occurredAt,
      failureCode: typeof b.failureCode === 'string' ? b.failureCode : undefined,
      chain,
    };
  }

  signWebhook(payload: Record<string, unknown>, at: Date = this.now()): RailWebhookRequest {
    const body = JSON.stringify(payload);
    const timestamp = Math.floor(at.getTime() / 1000).toString();
    return {
      headers: {
        'x-chain-signature': signPayload(this.options.secret, timestamp, body),
        'x-chain-timestamp': timestamp,
      },
      body,
    };
  }

  private chainFailureCode(err: unknown, transient: 'chain.unavailable' | 'chain.broadcast_failed'): string {
    return err instanceof ChainNotConfiguredError ? 'chain.not_configured' : transient;
  }

  private async paidAt(address: string): Promise<PaidAt | null> {
    if (!address) return null;
    const all = await this.chain.inboundTransfers(address);
    const first = all[0];
    if (!first) return null;
    const inAsset = all.filter((t) => t.assetId === first.assetId);
    const final = inAsset.filter((t) => t.confirmations >= this.minConfirmations);
    return {
      assetId: first.assetId,
      final,
      shallow: inAsset.filter((t) => t.confirmations < this.minConfirmations),
      total: final.reduce((sum, t) => sum + t.amount, 0n),
    };
  }
}

function countedUpTo(transfers: readonly ConfirmedTransfer[], authorized: Amount | undefined): readonly ConfirmedTransfer[] {
  if (authorized === undefined) return transfers;
  let sum = 0n;
  for (let i = 0; i < transfers.length; i++) {
    sum += transfers[i]!.amount;
    if (sum >= authorized) return transfers.slice(0, i + 1);
  }
  return transfers;
}

interface PaidAt {
  readonly assetId: string;
  readonly final: readonly ConfirmedTransfer[];
  readonly shallow: readonly ConfirmedTransfer[];
  readonly total: Amount;
}

export class RailOutcomeUnknownError extends Error {
  readonly code = 'pay.rail_outcome_unknown';
  constructor(cause: unknown) {
    super('Chain send outcome is unknown; preserve the original claim', { cause });
    this.name = 'RailOutcomeUnknownError';
  }
}
