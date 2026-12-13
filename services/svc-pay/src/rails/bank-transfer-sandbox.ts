import { createHash } from 'node:crypto';
import { isExplicitDevOrTestEnv } from '@intafaced/config';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import {
  railFailure,
  railHealthStaleReason,
  railRefusalIfBlocking,
  RAIL_HEALTH_MAX_STALENESS_MS,
  RAIL_MARKED_DOWN,
  RAIL_SANDBOX_ONLY,
  type CaptureRailStatus,
  type PaymentIntent,
  type RailAdapter,
  type RailCapability,
  type RailEvent,
  type RailHealth,
  type RailProbeResult,
  type RailResult,
  type RailWebhookRequest,
} from './rail-adapter.js';
import { requireToleranceSeconds, signPayload, verifySignature } from './webhook-signature.js';
import { PAYER_NAME_MAX } from '../payer-name/match.js';

export interface BankTransferSandboxOptions {
  readonly secret: string;
  readonly now?: () => Date;
  readonly toleranceSeconds: number;
}

interface InboundTransfer {
  readonly id: string;
  readonly amount: Amount;
  readonly assetId: string;
  readonly payerName: string | null;
}

interface BankAccount {
  readonly ref: string;
  readonly paymentId: string;
  readonly assetId: string;
  authorized: Amount | null;
  payerNames: readonly (string | null)[];
  captured: boolean;
  capturedAt?: Date;
}

const BANK_TRANSFER_SANDBOX_SECRET_ENV = 'PAY_BANK_TRANSFER_SANDBOX_WEBHOOK_SECRET';

export function bankTransferSandboxFromEnv(
  env: Record<string, string | undefined>,
  toleranceSeconds: number,
): BankTransferSandboxAdapter | null {
  const secret = env[BANK_TRANSFER_SANDBOX_SECRET_ENV]?.trim() ?? '';
  if (!secret) return null;
  if (!isExplicitDevOrTestEnv(env)) {
    throw new Error(`${BANK_TRANSFER_SANDBOX_SECRET_ENV} is set, and the TEST bank runs only under APP_ENV dev or test. Unset it here.`);
  }
  if (secret.length < 32) throw new Error(`${BANK_TRANSFER_SANDBOX_SECRET_ENV} must be at least 32 characters`);
  return new BankTransferSandboxAdapter({ secret, toleranceSeconds });
}

export function bankTransferReference(paymentId: string): string {
  const digest = createHash('sha256').update(`bank-transfer:${paymentId}`).digest('hex').slice(0, 12).toUpperCase();
  return `BT${digest}`;
}

export class BankTransferSandboxAdapter implements RailAdapter {
  readonly id = 'bank-transfer-sandbox';
  readonly capabilities: readonly RailCapability[] = ['authorize', 'capture', 'webhook'];
  readonly mode = 'sandbox' as const;
  readonly checksPayerName = true;

  private readonly accounts = new Map<string, BankAccount>();
  private readonly transfers = new Map<string, InboundTransfer[]>();
  private readonly now: () => Date;
  private lastContact: Date;
  private forcedFailure: { code: string; reason: string } | null = null;
  private up = true;

  constructor(private readonly options: BankTransferSandboxOptions) {
    requireToleranceSeconds(options.toleranceSeconds);
    this.now = options.now ?? (() => new Date());
    this.lastContact = this.now();
  }

  health(): RailHealth {
    const ageMs = this.now().getTime() - this.lastContact.getTime();
    if (ageMs > RAIL_HEALTH_MAX_STALENESS_MS) {
      return { healthy: false, latencyMs: 12, lastUpdate: this.lastContact, reason: railHealthStaleReason(ageMs) };
    }
    if (!this.up) return { healthy: false, latencyMs: 12, lastUpdate: this.lastContact, reason: RAIL_MARKED_DOWN };
    return { healthy: true, latencyMs: 12, lastUpdate: this.lastContact, reason: RAIL_SANDBOX_ONLY };
  }

  async probe(): Promise<RailProbeResult> {
    if (!this.up) return { ok: false, reason: RAIL_MARKED_DOWN };
    this.lastContact = this.now();
    return { ok: true };
  }

  failNext(code = 'bank.unavailable', reason = 'Simulated bank failure'): void {
    this.forcedFailure = { code, reason };
  }

  setHealthy(up: boolean): void {
    this.up = up;
  }

  reset(): void {
    this.accounts.clear();
    this.transfers.clear();
    this.forcedFailure = null;
    this.up = true;
    this.lastContact = this.now();
  }

  receive(event: RailEvent | null): boolean {
    if (!event || event.railId !== this.id || event.type !== 'captured') return false;
    if (event.amount === undefined || event.amount <= 0n || !event.assetId) return false;
    const list = this.transfers.get(event.railRef) ?? [];
    if (list.some((t) => t.id === event.eventId)) return false;
    list.push({ id: event.eventId, amount: event.amount, assetId: event.assetId, payerName: event.payerName ?? null });
    this.transfers.set(event.railRef, list);
    return true;
  }

  async authorize(p: PaymentIntent): Promise<RailResult> {
    const ref = bankTransferReference(p.paymentId);
    const blocked = railRefusalIfBlocking(this, { amount: p.amount, assetId: p.assetId, railRef: ref, at: this.now() });
    if (blocked) return blocked;
    this.lastContact = this.now();
    const forced = this.takeForcedFailure(ref, p.amount, p.assetId);
    if (forced) return forced;
    if (p.amount <= 0n) {
      return railFailure({
        railRef: ref,
        amount: p.amount,
        assetId: p.assetId,
        failureCode: 'authorize.invalid_amount',
        failureReason: 'Authorization amount must be positive',
        at: this.now(),
      });
    }

    const account = this.accounts.get(ref) ?? {
      ref,
      paymentId: p.paymentId,
      assetId: p.assetId,
      authorized: null,
      payerNames: [],
      captured: false,
    };
    this.accounts.set(ref, account);
    if (account.authorized !== null) return this.result(account, 'authorized', account.authorized);

    const counted = this.transfersIn(ref, p.assetId);
    const received = counted.reduce((sum, t) => sum + t.amount, 0n);
    const payerNames = counted.map((t) => t.payerName);
    if (received < p.amount) {
      return {
        ok: true,
        railRef: ref,
        status: 'pending',
        amount: p.amount,
        assetId: p.assetId,
        at: this.now(),
        raw: { received: formatAmount(received), missing: formatAmount(p.amount - received) },
        payerNames,
      };
    }
    account.authorized = received;
    account.payerNames = payerNames;
    return this.result(account, 'authorized', received);
  }

  async capture(ref: string): Promise<RailResult> {
    const account = this.accounts.get(ref);
    const blocked = railRefusalIfBlocking(this, {
      amount: account?.authorized ?? 0n,
      assetId: account?.assetId ?? '',
      railRef: ref,
      at: this.now(),
    });
    if (blocked) return blocked;
    this.lastContact = this.now();
    if (!account || account.authorized === null) {
      return railFailure({
        railRef: ref,
        amount: 0n,
        assetId: account?.assetId ?? '',
        failureCode: account ? 'capture.not_authorized' : 'rail.unknown_reference',
        failureReason: account ? 'Nothing has been authorized on this reference' : `No transfer reference ${ref}`,
        at: this.now(),
      });
    }
    const forced = this.takeForcedFailure(ref, account.authorized, account.assetId);
    if (forced) return forced;
    if (!account.captured) account.capturedAt = this.now();
    account.captured = true;
    return this.result(account, 'captured', account.authorized);
  }

  async queryCapture(ref: string): Promise<CaptureRailStatus> {
    const account = this.accounts.get(ref);
    if (!account || !account.captured || account.authorized === null) return { status: 'not_captured' };
    return {
      status: 'captured',
      railRef: account.ref,
      amount: account.authorized,
      assetId: account.assetId,
      at: account.capturedAt ?? this.now(),
    };
  }

  async refund(ref: string, amount: Amount): Promise<RailResult> {
    return railFailure({
      railRef: ref,
      amount,
      assetId: this.accounts.get(ref)?.assetId ?? '',
      failureCode: 'rail.operation_unsupported',
      failureReason: 'The TEST bank does not send money back to a payer',
      at: this.now(),
    });
  }

  async payout(): Promise<RailResult> {
    return railFailure({
      railRef: '',
      amount: 0n,
      assetId: '',
      failureCode: 'rail.operation_unsupported',
      failureReason: 'The TEST bank does not pay out',
      at: this.now(),
    });
  }

  verifyWebhook(req: RailWebhookRequest): RailEvent | null {
    const ok = verifySignature({
      body: req.body,
      signature: req.headers['x-bank-signature'],
      timestamp: req.headers['x-bank-timestamp'],
      secret: this.options.secret,
      toleranceSeconds: this.options.toleranceSeconds,
      now: this.now(),
    });
    if (!ok) return null;
    let body: unknown;
    try {
      body = JSON.parse(req.body);
    } catch {
      return null;
    }
    return toRailEvent(this.id, body);
  }

  signWebhook(payload: Record<string, unknown>, at: Date = this.now()): RailWebhookRequest {
    const body = JSON.stringify(payload);
    const timestamp = Math.floor(at.getTime() / 1000).toString();
    return { headers: { 'x-bank-signature': signPayload(this.options.secret, timestamp, body), 'x-bank-timestamp': timestamp }, body };
  }

  private transfersIn(ref: string, assetId: string): InboundTransfer[] {
    return (this.transfers.get(ref) ?? []).filter((t) => t.assetId === assetId);
  }

  private takeForcedFailure(railRef: string, amount: Amount, assetId: string): RailResult | null {
    if (this.forcedFailure === null) return null;
    const { code, reason } = this.forcedFailure;
    this.forcedFailure = null;
    return railFailure({ railRef, amount, assetId, failureCode: code, failureReason: reason, at: this.now() });
  }

  private result(account: BankAccount, status: 'authorized' | 'captured', amount: Amount): RailResult {
    return {
      ok: true,
      railRef: account.ref,
      status,
      amount,
      assetId: account.assetId,
      at: this.now(),
      raw: { paymentId: account.paymentId },
      payerNames: account.payerNames,
    };
  }
}

function toRailEvent(railId: string, body: unknown): RailEvent | null {
  if (typeof body !== 'object' || body === null) return null;
  const b = body as Record<string, unknown>;
  const eventId = typeof b.id === 'string' && b.id.trim() ? b.id.trim() : null;
  const type = b.type === 'captured' || b.type === 'failed' ? b.type : null;
  const railRef = typeof b.ref === 'string' && /^[\x21-\x7e]{1,200}$/.test(b.ref) ? b.ref : null;
  if (!eventId || !type || !railRef) return null;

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
  if (b.assetId !== undefined && (typeof b.assetId !== 'string' || !/^[A-Z0-9]{2,12}$/.test(b.assetId))) return null;
  const assetId = typeof b.assetId === 'string' ? b.assetId : undefined;

  let payerName: string | undefined;
  if (b.payerName !== undefined && b.payerName !== null) {
    if (typeof b.payerName !== 'string') return null;
    // External: A control character is never part of a name, and Postgres text cannot hold NUL: read it as a space.
    const name = b.payerName.replace(/\p{Cc}+/gu, ' ').trim();
    if (name.length > PAYER_NAME_MAX) return null;
    if (name) payerName = name;
  }

  const occurredAt = typeof b.occurredAt === 'string' ? new Date(b.occurredAt) : new Date();
  if (Number.isNaN(occurredAt.getTime())) return null;

  return {
    railId,
    eventId,
    type,
    railRef,
    ...(amount !== undefined ? { amount } : {}),
    ...(assetId ? { assetId } : {}),
    occurredAt,
    ...(typeof b.failureCode === 'string' ? { failureCode: b.failureCode } : {}),
    ...(payerName ? { payerName } : {}),
  };
}
