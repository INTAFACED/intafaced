import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { formatAmount, type Amount } from '@intafaced/ledger-client';
import {
  PayError,
  assertDueWebhookDeliveriesBatchLimit,
  assertWebhookDeliveryListLimit,
  assertWebhookEndpointListLimit,
  type PaymentStatus,
  type PaymentView,
} from './payment-service.js';
import { paymentModeFromRail } from './sandbox-key-routing.js';
import { signPayload } from './rails/webhook-signature.js';
import { pinnedPost, type WebhookTransport } from './webhook-pinned-post.js';
import {
  assertPublicWebhookUrl,
  publicDnsResolver,
  resolvePublicAddresses,
  systemResolver,
  type ResolvedAddress,
  type WebhookResolver,
} from './webhook-url-guard.js';
import { MERCHANT_WEBHOOK_EVENT_TYPES } from '@intafaced/contracts/pay-merchant-ops-procedures';
import { SEALED_WEBHOOK_SECRET_PREFIX, WEBHOOK_SECRET_KEY_UNSET, openWebhookSecret, sealWebhookSecret } from './webhook-secret-seal.js';
import { recordMerchantNotification, type NewNotification } from './merchant-ops/notifications.js';
import type { Sql } from 'postgres';

export type MerchantWebhookEventType = (typeof MERCHANT_WEBHOOK_EVENT_TYPES)[number];

export type WebhookEndpointStatus = 'active' | 'disabled';
export type WebhookDeliveryStatus = 'pending' | 'delivered' | 'failed' | 'dead' | 'unknown';
export type WebhookAttemptOutcome = 'delivered' | 'failed' | 'unknown';

export interface MerchantWebhookEndpoint {
  readonly id: string;
  readonly merchantId: string;
  readonly url: string;
  readonly status: WebhookEndpointStatus;
  readonly disabledReason: string | null;
  readonly consecutiveFailures: number;
  readonly eventTypes: readonly MerchantWebhookEventType[];
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface MerchantWebhookEndpointCreated extends MerchantWebhookEndpoint {
  readonly secret: string;
}

export interface MerchantWebhookDelivery {
  readonly id: string;
  readonly endpointId: string;
  readonly merchantId: string;
  readonly eventId: string;
  readonly eventType: MerchantWebhookEventType;
  readonly payload: unknown;
  readonly status: WebhookDeliveryStatus;
  readonly attempts: number;
  readonly nextAttemptAt: Date;
  readonly lastStatusCode: number | null;
  readonly lastError: string | null;
  readonly createdAt: Date;
  readonly deliveredAt: Date | null;
}

export interface ClaimedWebhookDelivery extends MerchantWebhookDelivery {
  readonly secret: string | null;
  readonly url: string;
  readonly previousSecret: string | null;
  readonly previousSecretUntil: Date | null;
  readonly resendRequestId: string | null;
  /** This claim's fence: only the sender holding it records the attempt's outcome or lets the claim go. */
  readonly claimedAt: Date;
  /** The claim before this one ended with no outcome recorded: its sender crashed or lost the database mid-attempt. */
  readonly lostClaim: boolean;
  /** Claims lost in a row, this one's predecessor included. A recorded send outcome sets it back to 0. */
  readonly lostClaims: number;
}

export interface WebhookAttempt {
  readonly deliveryId: string;
  readonly merchantId: string;
  readonly attemptNo: number;
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly outcome: WebhookAttemptOutcome;
  readonly statusCode: number | null;
  readonly error: string | null;
  readonly resendRequestId: string | null;
}

export interface WebhookAttemptResult {
  readonly status: WebhookDeliveryStatus;
  readonly attempts: number;
  readonly nextAttemptAt: Date;
  readonly statusCode: number | null;
  readonly error: string | null;
  readonly deliveredAt: Date | null;
  readonly attempt: WebhookAttempt;
  /** The claim this outcome belongs to. A sender whose claim was taken over records nothing. */
  readonly claimedAt: Date;
  readonly lostClaims: number;
}

export interface PaymentEventNotify {
  readonly type: MerchantWebhookEventType;
  readonly payment: PaymentView;
}

export interface MerchantWebhookRuntime {
  readonly now?: () => Date;
  readonly transport?: WebhookTransport;
  readonly resolver?: WebhookResolver;
  readonly allowLocalHttp?: boolean;
  readonly disableAfterSeconds?: number | null;
  readonly maxAttempts?: number;
  readonly retryScheduleSeconds?: readonly number[] | null;
}

const DELIVERY_TIMEOUT_MS = 10_000;

class DeadlineExceeded extends Error {}

function withDeadline<T>(work: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new DeadlineExceeded('deadline')), Math.max(0, ms));
    work.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e) => {
        clearTimeout(timer);
        reject(e);
      },
    );
  });
}

function isTimeout(err: unknown): boolean {
  if (err instanceof DeadlineExceeded) return true;
  const name = (err as { name?: unknown } | null)?.name;
  const code = (err as { code?: unknown } | null)?.code;
  return name === 'TimeoutError' || name === 'AbortError' || code === 'ABORT_ERR' || code === 23;
}

export const WEBHOOK_CLAIM_LEASE_MS = 60_000;

/** The error a delivery is set aside with when it lost more claims in a row than it may be tried. */
export const WEBHOOK_ATTEMPT_LOST = 'webhook_attempt_lost';

export interface EndpointFailure {
  readonly at: Date;
  readonly gone: boolean;
  readonly exhausted: boolean;
  readonly disableAfterSeconds: number | null;
}

type SwitchOffReason = 'receiver_gone' | 'delivery_exhausted';

function switchOffReason(failingSince: Date, failure: EndpointFailure): SwitchOffReason | null {
  if (failure.gone) return 'receiver_gone';
  if (!failure.exhausted || failure.disableAfterSeconds === null) return null;
  return failure.at.getTime() - failingSince.getTime() >= failure.disableAfterSeconds * 1000 ? 'delivery_exhausted' : null;
}

function switchedOffNotice(
  endpoint: { id: string; merchantId: string; url: string },
  reason: SwitchOffReason,
  failingSince: Date,
): NewNotification {
  const host = URL.canParse(endpoint.url) ? new URL(endpoint.url).host : endpoint.id;
  const why =
    reason === 'receiver_gone'
      ? `${host} answered HTTP 410 (gone)`
      : `${host} has accepted no event since ${failingSince.toISOString()} and an event ran out of tries`;
  return {
    merchantId: endpoint.merchantId,
    kind: 'webhook_failing',
    title: 'A webhook endpoint was turned off',
    body: `${why}, so we stopped sending to it. New events are kept and are sent once the endpoint is turned on again.`,
    subjectType: 'webhook_endpoint',
    subjectId: endpoint.id,
  };
}

function eventIdFor(type: MerchantWebhookEventType, payment: PaymentView): string {
  if (type === 'payment.refunded') {
    return `${type}:${payment.id}:${formatAmount(payment.refundedAmount)}`;
  }
  return `${type}:${payment.id}`;
}

function paymentStateBody(payment: PaymentView): Record<string, unknown> {
  return {
    id: payment.id,
    merchantId: payment.merchantId,
    profileId: payment.profileId,
    amount: formatAmount(payment.amount),
    assetId: payment.assetId,
    method: payment.method,
    railAdapter: payment.railAdapter,
    railRef: payment.railRef,
    status: payment.status as PaymentStatus,
    mode: paymentModeFromRail(payment.railAdapter),
    capturedAmount: formatAmount(payment.capturedAmount as Amount),
    refundedAmount: formatAmount(payment.refundedAmount as Amount),
    createdAt: payment.createdAt.toISOString(),
  };
}

export function buildSignedHeaders(
  secret: string,
  timestamp: string,
  rawBody: string,
  previousSecret?: string | null,
): Record<string, string> {
  const signatures = [
    signPayload(secret, timestamp, rawBody),
    ...(previousSecret ? [signPayload(previousSecret, timestamp, rawBody)] : []),
  ];
  return {
    'content-type': 'application/json',
    'x-intafaced-timestamp': timestamp,
    'x-intafaced-signature': signatures.join(','),
  };
}

function newId(): string {
  const b = randomBytes(16);
  b[6] = (b[6]! & 0x0f) | 0x40;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const hex = b.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function secretFor(): string {
  return randomBytes(32).toString('hex');
}

function hashSecret(secret: string): string {
  return createHash('sha256').update(secret).digest('hex');
}

export interface MerchantWebhookStore {
  readonly canReadSecrets: boolean;
  sealStoredSecrets(): Promise<number>;
  insertEndpoint(row: {
    id: string;
    merchantId: string;
    url: string;
    secretHash: string;
    secret: string;
    eventTypes?: readonly MerchantWebhookEventType[];
  }): Promise<MerchantWebhookEndpoint>;
  listEndpoints(merchantId: string, opts: { limit: number }): Promise<MerchantWebhookEndpoint[]>;
  listSubscribedEndpoints(merchantId: string, eventType: MerchantWebhookEventType): Promise<MerchantWebhookEndpoint[]>;
  getEndpoint(id: string): Promise<MerchantWebhookEndpoint | null>;
  setEndpointStatus(id: string, status: WebhookEndpointStatus, reason: string | null, consecutiveFailures: number): Promise<void>;
  recordEndpointFailure(id: string, failure: EndpointFailure): Promise<boolean>;
  resetEndpointFailures(id: string): Promise<void>;
  insertDelivery(row: {
    id: string;
    endpointId: string;
    merchantId: string;
    eventId: string;
    eventType: MerchantWebhookEventType;
    payload: unknown;
    nextAttemptAt: Date;
  }): Promise<MerchantWebhookDelivery | null>;
  claimDue(limit: number, now: Date): Promise<ClaimedWebhookDelivery[]>;
  /** Records the attempt and lets the claim go. False when the claim was no longer this sender's: nothing was written. */
  finishAttempt(id: string, result: WebhookAttemptResult): Promise<boolean>;
  /** Lets a claim go with no attempt made: the delivery waits for its lease to end, and no claim is counted lost. */
  releaseClaim(id: string, claimedAt: Date): Promise<void>;
  listDeliveries(merchantId: string, opts: { status?: WebhookDeliveryStatus; limit: number }): Promise<MerchantWebhookDelivery[]>;
  listAttempts(merchantId: string, deliveryId: string): Promise<WebhookAttempt[]>;
}

type MemEndpoint = {
  id: string;
  merchantId: string;
  url: string;
  status: WebhookEndpointStatus;
  disabledReason: string | null;
  consecutiveFailures: number;
  failingSince: Date | null;
  eventTypes: MerchantWebhookEventType[];
  createdAt: Date;
  updatedAt: Date;
  secret: string;
  secretHash: string;
  previousSecret: string | null;
  previousSecretUntil: Date | null;
};
type MemDelivery = {
  id: string;
  endpointId: string;
  merchantId: string;
  eventId: string;
  eventType: MerchantWebhookEventType;
  payload: unknown;
  status: WebhookDeliveryStatus;
  attempts: number;
  nextAttemptAt: Date;
  lastStatusCode: number | null;
  lastError: string | null;
  createdAt: Date;
  deliveredAt: Date | null;
  resendRequestId: string | null;
  claimedAt: Date | null;
  lostClaims: number;
};

const CLAIMABLE: ReadonlySet<WebhookDeliveryStatus> = new Set(['pending', 'failed', 'unknown']);

export class MemoryMerchantWebhookStore implements MerchantWebhookStore {
  readonly canReadSecrets: boolean = true;
  readonly endpoints = new Map<string, MemEndpoint>();
  readonly deliveries = new Map<string, MemDelivery>();
  readonly attempts: WebhookAttempt[] = [];
  readonly notices: NewNotification[] = [];

  async sealStoredSecrets(): Promise<number> {
    return 0;
  }

  async insertEndpoint(row: {
    id: string;
    merchantId: string;
    url: string;
    secretHash: string;
    secret: string;
    eventTypes?: readonly MerchantWebhookEventType[];
  }): Promise<MerchantWebhookEndpoint> {
    const now = new Date();
    const ep: MemEndpoint = {
      id: row.id,
      merchantId: row.merchantId,
      url: row.url,
      status: 'active',
      disabledReason: null,
      consecutiveFailures: 0,
      failingSince: null,
      eventTypes: [...(row.eventTypes ?? MERCHANT_WEBHOOK_EVENT_TYPES)],
      createdAt: now,
      updatedAt: now,
      secret: row.secret,
      secretHash: row.secretHash,
      previousSecret: null,
      previousSecretUntil: null,
    };
    this.endpoints.set(ep.id, ep);
    return publicEndpoint(ep);
  }

  async listEndpoints(merchantId: string, opts: { limit: number }): Promise<MerchantWebhookEndpoint[]> {
    return [...this.endpoints.values()]
      .filter((e) => e.merchantId === merchantId)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, opts.limit)
      .map(publicEndpoint);
  }

  async listSubscribedEndpoints(merchantId: string, eventType: MerchantWebhookEventType): Promise<MerchantWebhookEndpoint[]> {
    return [...this.endpoints.values()].filter((e) => e.merchantId === merchantId && e.eventTypes.includes(eventType)).map(publicEndpoint);
  }

  async getEndpoint(id: string): Promise<MerchantWebhookEndpoint | null> {
    const ep = this.endpoints.get(id);
    return ep ? publicEndpoint(ep) : null;
  }

  async setEndpointStatus(id: string, status: WebhookEndpointStatus, reason: string | null, consecutiveFailures: number): Promise<void> {
    const ep = this.endpoints.get(id);
    if (!ep) return;
    ep.status = status;
    ep.disabledReason = reason;
    ep.consecutiveFailures = consecutiveFailures;
    ep.failingSince = null;
    ep.updatedAt = new Date();
  }

  async recordEndpointFailure(id: string, failure: EndpointFailure): Promise<boolean> {
    const ep = this.endpoints.get(id);
    if (!ep) return false;
    ep.consecutiveFailures += 1;
    ep.failingSince ??= failure.at;
    ep.updatedAt = new Date();
    const reason = ep.status === 'active' ? switchOffReason(ep.failingSince, failure) : null;
    if (!reason) return false;
    ep.status = 'disabled';
    ep.disabledReason = reason;
    this.notices.push(switchedOffNotice(ep, reason, ep.failingSince));
    return true;
  }

  async resetEndpointFailures(id: string): Promise<void> {
    const ep = this.endpoints.get(id);
    if (!ep) return;
    ep.consecutiveFailures = 0;
    ep.failingSince = null;
    ep.updatedAt = new Date();
  }

  async insertDelivery(row: {
    id: string;
    endpointId: string;
    merchantId: string;
    eventId: string;
    eventType: MerchantWebhookEventType;
    payload: unknown;
    nextAttemptAt: Date;
  }): Promise<MerchantWebhookDelivery | null> {
    for (const d of this.deliveries.values()) {
      if (d.endpointId === row.endpointId && d.eventId === row.eventId) return null;
    }
    const now = new Date();
    const delivery: MemDelivery = {
      id: row.id,
      endpointId: row.endpointId,
      merchantId: row.merchantId,
      eventId: row.eventId,
      eventType: row.eventType,
      payload: row.payload,
      status: 'pending',
      attempts: 0,
      nextAttemptAt: row.nextAttemptAt,
      lastStatusCode: null,
      lastError: null,
      createdAt: now,
      deliveredAt: null,
      resendRequestId: null,
      claimedAt: null,
      lostClaims: 0,
    };
    this.deliveries.set(delivery.id, delivery);
    return publicDelivery(delivery);
  }

  async claimDue(limit: number, now: Date): Promise<ClaimedWebhookDelivery[]> {
    const leaseUntil = new Date(now.getTime() + WEBHOOK_CLAIM_LEASE_MS);
    const due = [...this.deliveries.values()]
      .filter((d) => CLAIMABLE.has(d.status))
      .filter((d) => d.nextAttemptAt.getTime() <= now.getTime())
      .filter((d) => this.endpoints.get(d.endpointId)?.status === 'active')
      .sort((a, b) => a.nextAttemptAt.getTime() - b.nextAttemptAt.getTime())
      .slice(0, limit);
    const out: ClaimedWebhookDelivery[] = [];
    for (const d of due) {
      const ep = this.endpoints.get(d.endpointId);
      if (!ep || ep.status !== 'active') continue;
      const lostClaim = d.claimedAt !== null;
      if (lostClaim) d.lostClaims += 1;
      d.nextAttemptAt = leaseUntil;
      d.claimedAt = new Date(now.getTime());
      out.push({
        ...publicDelivery(d),
        secret: ep.secret,
        url: ep.url,
        previousSecret: ep.previousSecret,
        previousSecretUntil: ep.previousSecretUntil,
        resendRequestId: d.resendRequestId,
        claimedAt: d.claimedAt,
        lostClaim,
        lostClaims: d.lostClaims,
      });
    }
    return out;
  }

  async finishAttempt(id: string, result: WebhookAttemptResult): Promise<boolean> {
    const d = this.deliveries.get(id);
    if (!d || d.claimedAt?.getTime() !== result.claimedAt.getTime()) return false;
    d.status = result.status;
    d.attempts = result.attempts;
    d.nextAttemptAt = result.nextAttemptAt;
    d.lastStatusCode = result.statusCode;
    d.lastError = result.error;
    if (result.deliveredAt) d.deliveredAt = result.deliveredAt;
    d.resendRequestId = null;
    d.claimedAt = null;
    d.lostClaims = result.lostClaims;
    this.attempts.push(result.attempt);
    return true;
  }

  async releaseClaim(id: string, claimedAt: Date): Promise<void> {
    const d = this.deliveries.get(id);
    if (d?.claimedAt?.getTime() === claimedAt.getTime()) d.claimedAt = null;
  }

  async listDeliveries(merchantId: string, opts: { status?: WebhookDeliveryStatus; limit: number }): Promise<MerchantWebhookDelivery[]> {
    return [...this.deliveries.values()]
      .filter((d) => d.merchantId === merchantId)
      .filter((d) => (opts.status ? d.status === opts.status : true))
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
      .slice(0, opts.limit)
      .map(publicDelivery);
  }

  async listAttempts(merchantId: string, deliveryId: string): Promise<WebhookAttempt[]> {
    return this.attempts
      .filter((a) => a.merchantId === merchantId && a.deliveryId === deliveryId)
      .sort((a, b) => a.attemptNo - b.attemptNo);
  }

  rollSecret(id: string, secret: string, overlapUntil: Date | null): void {
    const ep = this.endpoints.get(id);
    if (!ep) return;
    ep.previousSecret = overlapUntil ? ep.secret : null;
    ep.previousSecretUntil = overlapUntil;
    ep.secret = secret;
  }

  requestResend(deliveryId: string, requestId: string, now: Date): void {
    const d = this.deliveries.get(deliveryId);
    if (!d) return;
    d.status = 'pending';
    d.nextAttemptAt = now;
    d.resendRequestId = requestId;
  }
}

function publicEndpoint(ep: MemEndpoint): MerchantWebhookEndpoint {
  return {
    id: ep.id,
    merchantId: ep.merchantId,
    url: ep.url,
    status: ep.status,
    disabledReason: ep.disabledReason,
    consecutiveFailures: ep.consecutiveFailures,
    eventTypes: [...ep.eventTypes],
    createdAt: ep.createdAt,
    updatedAt: ep.updatedAt,
  };
}

function publicDelivery(d: MemDelivery): MerchantWebhookDelivery {
  const { resendRequestId: _resend, claimedAt: _claim, lostClaims: _lost, ...rest } = d;
  return { ...rest };
}

const FailingEndpoint = z.object({
  merchant_id: z.string(),
  url: z.string(),
  status: z.enum(['active', 'disabled']),
  failing_since: z.date(),
});

const FencedRows = z.object({ n: z.number() });

const StoredSecretsRow = z.object({
  id: z.string(),
  signing_secret: z.string(),
  previous_signing_secret: z.string().nullable(),
});

export class PostgresMerchantWebhookStore implements MerchantWebhookStore {
  constructor(
    private readonly sql: Sql,
    private readonly secretKey: Buffer | null,
  ) {}

  get canReadSecrets(): boolean {
    return this.secretKey !== null;
  }

  async sealStoredSecrets(): Promise<number> {
    const sealed = `${SEALED_WEBHOOK_SECRET_PREFIX}%`;
    const rows = StoredSecretsRow.array().parse(
      await this.sql`
      SELECT id, signing_secret, previous_signing_secret
        FROM pay.merchant_webhook_endpoints
       WHERE signing_secret NOT LIKE ${sealed} OR previous_signing_secret NOT LIKE ${sealed}
    `,
    );
    const seal = (id: string, stored: string) =>
      stored.startsWith(SEALED_WEBHOOK_SECRET_PREFIX) ? stored : sealWebhookSecret(this.secretKey, id, stored);
    let converted = 0;
    for (const row of rows) {
      const previous = row.previous_signing_secret;
      const updated = await this.sql`
        UPDATE pay.merchant_webhook_endpoints
           SET signing_secret = ${seal(row.id, row.signing_secret)},
               previous_signing_secret = ${previous === null ? null : seal(row.id, previous)}
         WHERE id = ${row.id}
           AND signing_secret = ${row.signing_secret}
           AND previous_signing_secret IS NOT DISTINCT FROM ${previous}
         RETURNING id
      `;
      converted += updated.length;
    }
    return converted;
  }

  private open(endpointId: string, stored: string): string | null {
    try {
      return openWebhookSecret(this.secretKey, endpointId, stored);
    } catch {
      return null;
    }
  }

  async insertEndpoint(row: {
    id: string;
    merchantId: string;
    url: string;
    secretHash: string;
    secret: string;
    eventTypes?: readonly MerchantWebhookEventType[];
  }): Promise<MerchantWebhookEndpoint> {
    const eventTypes = [...(row.eventTypes ?? MERCHANT_WEBHOOK_EVENT_TYPES)];
    const rows = (await this.sql`
      INSERT INTO pay.merchant_webhook_endpoints
        (id, merchant_id, url, secret_hash, signing_secret, status, consecutive_failures, event_types)
      VALUES
        (${row.id}, ${row.merchantId}, ${row.url}, ${row.secretHash}, ${sealWebhookSecret(this.secretKey, row.id, row.secret)}, 'active', 0, ${eventTypes}::text[])
      RETURNING id, merchant_id, url, status, disabled_reason, consecutive_failures, event_types, created_at, updated_at
    `) as ReadonlyArray<EndpointRow>;
    return mapEndpoint(rows[0]!);
  }

  async listEndpoints(merchantId: string, opts: { limit: number }): Promise<MerchantWebhookEndpoint[]> {
    const rows = (await this.sql`
      SELECT id, merchant_id, url, status, disabled_reason, consecutive_failures, event_types, created_at, updated_at
        FROM pay.merchant_webhook_endpoints
       WHERE merchant_id = ${merchantId}
       ORDER BY created_at DESC
       LIMIT ${opts.limit}
    `) as ReadonlyArray<EndpointRow>;
    return rows.map(mapEndpoint);
  }

  async listSubscribedEndpoints(merchantId: string, eventType: MerchantWebhookEventType): Promise<MerchantWebhookEndpoint[]> {
    const rows = (await this.sql`
      SELECT id, merchant_id, url, status, disabled_reason, consecutive_failures, event_types, created_at, updated_at
        FROM pay.merchant_webhook_endpoints
       WHERE merchant_id = ${merchantId} AND ${eventType} = ANY(event_types)
       ORDER BY created_at DESC
    `) as ReadonlyArray<EndpointRow>;
    return rows.map(mapEndpoint);
  }

  async getEndpoint(id: string): Promise<MerchantWebhookEndpoint | null> {
    const rows = (await this.sql`
      SELECT id, merchant_id, url, status, disabled_reason, consecutive_failures, event_types,
             created_at, updated_at
        FROM pay.merchant_webhook_endpoints
       WHERE id = ${id}
    `) as ReadonlyArray<EndpointRow>;
    return rows[0] ? mapEndpoint(rows[0]) : null;
  }

  async setEndpointStatus(id: string, status: WebhookEndpointStatus, reason: string | null, consecutiveFailures: number): Promise<void> {
    await this.sql`
      UPDATE pay.merchant_webhook_endpoints
         SET status = ${status},
             disabled_reason = ${reason},
             consecutive_failures = ${consecutiveFailures},
             failing_since = NULL,
             updated_at = now()
       WHERE id = ${id}
    `;
  }

  async recordEndpointFailure(id: string, failure: EndpointFailure): Promise<boolean> {
    return this.sql.begin(async (tx) => {
      const rows = await tx`
        UPDATE pay.merchant_webhook_endpoints
           SET consecutive_failures = consecutive_failures + 1,
               failing_since = COALESCE(failing_since, ${failure.at.toISOString()}::timestamptz),
               updated_at = now()
         WHERE id = ${id}
         RETURNING merchant_id, url, status, failing_since
      `;
      const [ep] = FailingEndpoint.array().parse(rows);
      const reason = ep?.status === 'active' ? switchOffReason(ep.failing_since, failure) : null;
      if (!ep || !reason) return false;
      await tx`
        UPDATE pay.merchant_webhook_endpoints SET status = 'disabled', disabled_reason = ${reason} WHERE id = ${id}
      `;
      await recordMerchantNotification(tx, switchedOffNotice({ id, merchantId: ep.merchant_id, url: ep.url }, reason, ep.failing_since));
      return true;
    });
  }

  async resetEndpointFailures(id: string): Promise<void> {
    await this.sql`
      UPDATE pay.merchant_webhook_endpoints
         SET consecutive_failures = 0, failing_since = NULL, updated_at = now()
       WHERE id = ${id}
    `;
  }

  async insertDelivery(row: {
    id: string;
    endpointId: string;
    merchantId: string;
    eventId: string;
    eventType: MerchantWebhookEventType;
    payload: unknown;
    nextAttemptAt: Date;
  }): Promise<MerchantWebhookDelivery | null> {
    const rows = (await this.sql`
      INSERT INTO pay.merchant_webhook_deliveries
        (id, endpoint_id, merchant_id, event_id, event_type, payload, status, attempts, next_attempt_at)
      VALUES
        (${row.id}, ${row.endpointId}, ${row.merchantId}, ${row.eventId}, ${row.eventType},
         ${row.payload as never}, 'pending', 0, ${row.nextAttemptAt.toISOString()})
      ON CONFLICT (endpoint_id, event_id) DO NOTHING
      RETURNING id, endpoint_id, merchant_id, event_id, event_type, payload, status, attempts,
                next_attempt_at, last_status_code, last_error, created_at, delivered_at
    `) as ReadonlyArray<DeliveryRow>;
    if (rows.length === 0) return null;
    return mapDelivery(rows[0]!);
  }

  async claimDue(limit: number, now: Date): Promise<ClaimedWebhookDelivery[]> {
    const leaseUntil = new Date(now.getTime() + WEBHOOK_CLAIM_LEASE_MS).toISOString();
    const nowIso = now.toISOString();
    const rows = (await this.sql`
      WITH due AS (
        SELECT d.id, d.claimed_at IS NOT NULL AS lost_claim
          FROM pay.merchant_webhook_deliveries d
          JOIN pay.merchant_webhook_endpoints e ON e.id = d.endpoint_id
         WHERE e.status = 'active'
           AND d.status IN ('pending', 'failed', 'unknown')
           AND d.next_attempt_at <= ${nowIso}
         ORDER BY d.next_attempt_at ASC
         LIMIT ${limit}
         FOR UPDATE OF d SKIP LOCKED
      ),
      claimed AS (
        UPDATE pay.merchant_webhook_deliveries d
           SET next_attempt_at = ${leaseUntil},
               claimed_at = ${nowIso},
               lost_claims = d.lost_claims + CASE WHEN due.lost_claim THEN 1 ELSE 0 END
          FROM due
         WHERE d.id = due.id
      RETURNING d.id, d.endpoint_id, d.merchant_id, d.event_id, d.event_type, d.payload, d.status,
                d.attempts, d.next_attempt_at, d.last_status_code, d.last_error, d.created_at, d.delivered_at,
                d.resend_request_id, d.claimed_at, d.lost_claims, due.lost_claim
      )
      SELECT c.id, c.endpoint_id, c.merchant_id, c.event_id, c.event_type, c.payload, c.status,
             c.attempts, c.next_attempt_at, c.last_status_code, c.last_error, c.created_at, c.delivered_at,
             c.resend_request_id, c.claimed_at, c.lost_claims, c.lost_claim,
             e.signing_secret, e.url, e.previous_signing_secret, e.previous_secret_until
        FROM claimed c
        JOIN pay.merchant_webhook_endpoints e ON e.id = c.endpoint_id
    `) as ReadonlyArray<
      DeliveryRow & {
        signing_secret: string;
        url: string;
        previous_signing_secret: string | null;
        previous_secret_until: Date | string | null;
        resend_request_id: string | null;
        claimed_at: Date | string;
        lost_claims: number;
        lost_claim: boolean;
      }
    >;
    return rows.map((r) => ({
      ...mapDelivery(r),
      secret: this.open(r.endpoint_id, r.signing_secret),
      url: r.url,
      previousSecret: r.previous_signing_secret === null ? null : this.open(r.endpoint_id, r.previous_signing_secret),
      previousSecretUntil: r.previous_secret_until ? new Date(r.previous_secret_until) : null,
      resendRequestId: r.resend_request_id,
      claimedAt: new Date(r.claimed_at),
      lostClaim: r.lost_claim,
      lostClaims: r.lost_claims,
    }));
  }

  async finishAttempt(id: string, result: WebhookAttemptResult): Promise<boolean> {
    const a = result.attempt;
    const rows = await this.sql`
      WITH updated AS (
        UPDATE pay.merchant_webhook_deliveries
           SET status = ${result.status},
               attempts = ${result.attempts},
               next_attempt_at = ${result.nextAttemptAt.toISOString()},
               last_status_code = ${result.statusCode},
               last_error = ${result.error},
               delivered_at = COALESCE(${result.deliveredAt ? result.deliveredAt.toISOString() : null}::timestamptz, delivered_at),
               resend_request_id = NULL,
               claimed_at = NULL,
               lost_claims = ${result.lostClaims}
         WHERE id = ${id}
           AND claimed_at = ${result.claimedAt.toISOString()}::timestamptz
         RETURNING id
      ),
      journal AS (
        INSERT INTO pay.merchant_webhook_attempts
          (delivery_id, merchant_id, attempt_no, started_at, finished_at, outcome, status_code, error, resend_request_id)
        SELECT updated.id, ${a.merchantId}, ${a.attemptNo}, ${a.startedAt.toISOString()}, ${a.finishedAt.toISOString()},
               ${a.outcome}, ${a.statusCode}, ${a.error}, ${a.resendRequestId}::uuid
          FROM updated
        ON CONFLICT DO NOTHING
      )
      SELECT count(*)::int AS n FROM updated
    `;
    return FencedRows.parse(rows[0]).n > 0;
  }

  async releaseClaim(id: string, claimedAt: Date): Promise<void> {
    await this.sql`
      UPDATE pay.merchant_webhook_deliveries
         SET claimed_at = NULL
       WHERE id = ${id} AND claimed_at = ${claimedAt.toISOString()}::timestamptz
    `;
  }

  async listDeliveries(merchantId: string, opts: { status?: WebhookDeliveryStatus; limit: number }): Promise<MerchantWebhookDelivery[]> {
    if (opts.status) {
      const rows = (await this.sql`
        SELECT id, endpoint_id, merchant_id, event_id, event_type, payload, status, attempts,
               next_attempt_at, last_status_code, last_error, created_at, delivered_at
          FROM pay.merchant_webhook_deliveries
         WHERE merchant_id = ${merchantId} AND status = ${opts.status}
         ORDER BY created_at DESC
         LIMIT ${opts.limit}
      `) as ReadonlyArray<DeliveryRow>;
      return rows.map(mapDelivery);
    }
    const rows = (await this.sql`
      SELECT id, endpoint_id, merchant_id, event_id, event_type, payload, status, attempts,
             next_attempt_at, last_status_code, last_error, created_at, delivered_at
        FROM pay.merchant_webhook_deliveries
       WHERE merchant_id = ${merchantId}
       ORDER BY created_at DESC
       LIMIT ${opts.limit}
    `) as ReadonlyArray<DeliveryRow>;
    return rows.map(mapDelivery);
  }

  async listAttempts(merchantId: string, deliveryId: string): Promise<WebhookAttempt[]> {
    const rows = (await this.sql`
      SELECT delivery_id, merchant_id, attempt_no, started_at, finished_at, outcome, status_code, error, resend_request_id
        FROM pay.merchant_webhook_attempts
       WHERE merchant_id = ${merchantId} AND delivery_id = ${deliveryId}
       ORDER BY attempt_no ASC
    `) as ReadonlyArray<{
      delivery_id: string;
      merchant_id: string;
      attempt_no: number;
      started_at: Date | string;
      finished_at: Date | string;
      outcome: WebhookAttemptOutcome;
      status_code: number | null;
      error: string | null;
      resend_request_id: string | null;
    }>;
    return rows.map((r) => ({
      deliveryId: r.delivery_id,
      merchantId: r.merchant_id,
      attemptNo: r.attempt_no,
      startedAt: new Date(r.started_at),
      finishedAt: new Date(r.finished_at),
      outcome: r.outcome,
      statusCode: r.status_code,
      error: r.error,
      resendRequestId: r.resend_request_id,
    }));
  }
}

type EndpointRow = {
  id: string;
  merchant_id: string;
  url: string;
  status: WebhookEndpointStatus;
  disabled_reason: string | null;
  consecutive_failures: number;
  event_types: MerchantWebhookEventType[] | null;
  created_at: Date | string;
  updated_at: Date | string;
};

type DeliveryRow = {
  id: string;
  endpoint_id: string;
  merchant_id: string;
  event_id: string;
  event_type: MerchantWebhookEventType;
  payload: unknown;
  status: WebhookDeliveryStatus;
  attempts: number;
  next_attempt_at: Date | string;
  last_status_code: number | null;
  last_error: string | null;
  created_at: Date | string;
  delivered_at: Date | string | null;
};

function mapEndpoint(row: EndpointRow): MerchantWebhookEndpoint {
  return {
    id: row.id,
    merchantId: row.merchant_id,
    url: row.url,
    status: row.status,
    disabledReason: row.disabled_reason,
    consecutiveFailures: row.consecutive_failures,
    eventTypes: [...(row.event_types ?? [])],
    createdAt: new Date(row.created_at),
    updatedAt: new Date(row.updated_at),
  };
}

function mapDelivery(row: DeliveryRow): MerchantWebhookDelivery {
  return {
    id: row.id,
    endpointId: row.endpoint_id,
    merchantId: row.merchant_id,
    eventId: row.event_id,
    eventType: row.event_type,
    payload: row.payload,
    status: row.status,
    attempts: row.attempts,
    nextAttemptAt: new Date(row.next_attempt_at),
    lastStatusCode: row.last_status_code,
    lastError: row.last_error,
    createdAt: new Date(row.created_at),
    deliveredAt: row.delivered_at ? new Date(row.delivered_at) : null,
  };
}

export interface WebhookDrainResult {
  readonly delivered: number;
  readonly failed: number;
  readonly unknown: number;
  readonly disabled: number;
  readonly sealed?: number;
  readonly unreadable?: number;
  readonly paused?: 'pay.webhook_retry_policy_unset' | typeof WEBHOOK_SECRET_KEY_UNSET;
}

export class MerchantWebhookService {
  private readonly now: () => Date;
  private readonly transport: WebhookTransport;
  private readonly resolver: WebhookResolver;
  private readonly allowLocalHttp: boolean;
  private readonly retrySchedule: readonly number[] | null;
  private readonly maxAttempts: number;
  private readonly disableAfterSeconds: number | null;

  constructor(
    private readonly store: MerchantWebhookStore,
    runtime: MerchantWebhookRuntime = {},
  ) {
    this.now = runtime.now ?? (() => new Date());
    this.transport = runtime.transport ?? pinnedPost;
    this.allowLocalHttp = runtime.allowLocalHttp === true;
    this.resolver = runtime.resolver ?? (this.allowLocalHttp ? systemResolver : publicDnsResolver);
    const schedule = runtime.retryScheduleSeconds ?? null;
    this.retrySchedule = schedule && schedule.length > 0 && schedule.every((s) => Number.isSafeInteger(s) && s > 0) ? [...schedule] : null;
    this.maxAttempts = runtime.maxAttempts ?? (this.retrySchedule ? this.retrySchedule.length + 1 : 1);
    this.disableAfterSeconds = runtime.disableAfterSeconds ?? null;
  }

  get retryPolicy(): readonly number[] | null {
    return this.retrySchedule;
  }

  async registerEndpoint(merchantId: string, url: string): Promise<MerchantWebhookEndpointCreated> {
    assertPublicWebhookUrl(url, { allowLocalHttp: this.allowLocalHttp });
    const secret = secretFor();
    const id = newId();
    const endpoint = await this.store.insertEndpoint({
      id,
      merchantId,
      url,
      secretHash: hashSecret(secret),
      secret,
    });
    return { ...endpoint, secret };
  }

  async listEndpoints(merchantId: string, limit?: number): Promise<MerchantWebhookEndpoint[]> {
    return this.store.listEndpoints(merchantId, { limit: assertWebhookEndpointListLimit(limit) });
  }

  async disableEndpoint(merchantId: string, endpointId: string, reason = 'disabled_by_merchant'): Promise<void> {
    const ep = await this.store.getEndpoint(endpointId);
    if (!ep || ep.merchantId !== merchantId) {
      throw new PayError('Webhook endpoint not found', 'pay.webhook_endpoint_not_found');
    }
    await this.store.setEndpointStatus(endpointId, 'disabled', reason, ep.consecutiveFailures);
  }

  async enableEndpoint(merchantId: string, endpointId: string): Promise<MerchantWebhookEndpoint> {
    const ep = await this.store.getEndpoint(endpointId);
    if (!ep || ep.merchantId !== merchantId) {
      throw new PayError('Webhook endpoint not found', 'pay.webhook_endpoint_not_found');
    }
    await this.store.setEndpointStatus(endpointId, 'active', null, 0);
    const refreshed = await this.store.getEndpoint(endpointId);
    if (!refreshed) {
      throw new PayError('Webhook endpoint not found', 'pay.webhook_endpoint_not_found');
    }
    return refreshed;
  }

  async enqueue(event: PaymentEventNotify): Promise<number> {
    const eventId = eventIdFor(event.type, event.payment);
    const createdAt = this.now().toISOString();
    const payload = {
      id: eventId,
      type: event.type,
      createdAt,
      data: { payment: paymentStateBody(event.payment) },
    };
    const endpoints = await this.store.listSubscribedEndpoints(event.payment.merchantId, event.type);
    let inserted = 0;
    for (const ep of endpoints) {
      const row = await this.store.insertDelivery({
        id: newId(),
        endpointId: ep.id,
        merchantId: event.payment.merchantId,
        eventId,
        eventType: event.type,
        payload,
        nextAttemptAt: this.now(),
      });
      if (row) inserted += 1;
    }
    return inserted;
  }

  async listDeliveries(
    merchantId: string,
    opts: { status?: WebhookDeliveryStatus; limit?: number } = {},
  ): Promise<MerchantWebhookDelivery[]> {
    return this.store.listDeliveries(merchantId, {
      status: opts.status,
      limit: assertWebhookDeliveryListLimit(opts.limit),
    });
  }

  async processDue(limit?: number): Promise<WebhookDrainResult> {
    const batch = assertDueWebhookDeliveriesBatchLimit(limit);
    const idle = { delivered: 0, failed: 0, unknown: 0, disabled: 0 };
    const sealed = this.store.canReadSecrets ? await this.store.sealStoredSecrets() : 0;
    const converted = sealed > 0 ? { sealed } : {};
    const schedule = this.retrySchedule;
    if (!schedule) return { ...idle, ...converted, paused: 'pay.webhook_retry_policy_unset' };
    if (!this.store.canReadSecrets) return { ...idle, paused: WEBHOOK_SECRET_KEY_UNSET };
    const due = await this.store.claimDue(batch, this.now());
    let delivered = 0;
    let failed = 0;
    let unknown = 0;
    let disabled = 0;
    let unreadable = 0;

    const attemptOf = (
      item: ClaimedWebhookDelivery,
      startedAt: Date,
      outcome: WebhookAttemptOutcome,
      statusCode: number | null,
      error: string | null,
    ): WebhookAttempt => ({
      deliveryId: item.id,
      merchantId: item.merchantId,
      attemptNo: item.attempts + 1,
      startedAt,
      finishedAt: this.now(),
      outcome,
      statusCode,
      error,
      resendRequestId: item.resendRequestId,
    });

    const fail = async (
      item: ClaimedWebhookDelivery,
      startedAt: Date,
      statusCode: number | null,
      error: string,
      outcome: 'failed' | 'unknown' = 'failed',
    ): Promise<void> => {
      const attempts = item.attempts + 1;
      const gone = statusCode === 410;
      const dead = attempts >= this.maxAttempts || gone;
      const backoff = schedule[Math.min(attempts - 1, schedule.length - 1)]!;
      let next = new Date(this.now().getTime() + backoff * 1000);
      if (outcome === 'unknown' && item.nextAttemptAt.getTime() > next.getTime()) next = item.nextAttemptAt;
      const recorded = await this.store.finishAttempt(item.id, {
        status: dead ? 'dead' : outcome,
        attempts,
        nextAttemptAt: next,
        statusCode,
        error,
        deliveredAt: null,
        attempt: attemptOf(item, startedAt, outcome, statusCode, error),
        claimedAt: item.claimedAt,
        lostClaims: 0,
      });
      if (!recorded) return;
      if (outcome === 'unknown') unknown += 1;
      else failed += 1;
      const wentOff = await this.store.recordEndpointFailure(item.endpointId, {
        at: this.now(),
        gone,
        exhausted: dead,
        disableAfterSeconds: this.disableAfterSeconds,
      });
      if (wentOff) disabled += 1;
    };

    const hungThisPass = new Set<string>();
    let reached = 0;
    try {
      for (const item of due) {
        reached += 1;
        if (hungThisPass.has(item.endpointId)) {
          await this.store.releaseClaim(item.id, item.claimedAt);
          continue;
        }
        const liveEndpoint = await this.store.getEndpoint(item.endpointId);
        if (!liveEndpoint || liveEndpoint.status !== 'active') {
          await this.store.releaseClaim(item.id, item.claimedAt);
          continue;
        }

        if (item.lostClaim && item.lostClaims > this.maxAttempts) {
          // Its sender died or lost the database on every claim: whatever in it stops a sender, it is set aside here
          // instead of being claimed for ever. Whether a lost claim reached the receiver is unknown, so it is not counted
          // against the endpoint. A resend from Deliveries gives it one more try.
          const at = this.now();
          const recorded = await this.store.finishAttempt(item.id, {
            status: 'dead',
            attempts: item.attempts + 1,
            nextAttemptAt: item.nextAttemptAt,
            statusCode: null,
            error: WEBHOOK_ATTEMPT_LOST,
            deliveredAt: null,
            attempt: attemptOf(item, at, 'unknown', null, WEBHOOK_ATTEMPT_LOST),
            claimedAt: item.claimedAt,
            lostClaims: item.lostClaims,
          });
          if (recorded) unknown += 1;
          continue;
        }

        if (item.secret === null) {
          unreadable += 1;
          await this.store.releaseClaim(item.id, item.claimedAt);
          continue;
        }
        const startedAt = this.now();
        if (!item.secret || item.secret.trim().length < 32) {
          await fail(item, startedAt, null, 'pay.webhook_not_configured');
          continue;
        }

        const deadline = Date.now() + DELIVERY_TIMEOUT_MS;
        let url: URL;
        try {
          url = assertPublicWebhookUrl(item.url, { allowLocalHttp: this.allowLocalHttp });
        } catch {
          await fail(item, startedAt, null, 'webhook_target_not_public');
          continue;
        }
        let addresses: readonly ResolvedAddress[];
        try {
          addresses = await withDeadline(
            resolvePublicAddresses(url.hostname, this.resolver, { allowLoopback: this.allowLocalHttp }),
            deadline - Date.now(),
          );
        } catch (err) {
          const timedOut = err instanceof DeadlineExceeded;
          if (timedOut) hungThisPass.add(item.endpointId);
          await fail(item, startedAt, null, timedOut ? 'webhook_dns_timeout' : 'webhook_target_not_public');
          continue;
        }

        const rawBody = JSON.stringify(item.payload);
        const now = this.now();
        const timestamp = String(Math.floor(now.getTime() / 1000));
        const overlap = item.previousSecret && item.previousSecretUntil && item.previousSecretUntil.getTime() > now.getTime();
        const headers = buildSignedHeaders(item.secret, timestamp, rawBody, overlap ? item.previousSecret : null);
        headers['x-intafaced-event-id'] = item.eventId;

        let res: { status: number };
        try {
          res = await this.transport({
            url,
            addresses,
            headers,
            body: rawBody,
            timeoutMs: Math.max(1, deadline - Date.now()),
          });
        } catch (err) {
          if (isTimeout(err)) {
            hungThisPass.add(item.endpointId);
            await fail(item, startedAt, null, 'webhook_timeout', 'unknown');
          } else await fail(item, startedAt, null, err instanceof Error ? err.message : 'delivery_error');
          continue;
        }
        if (res.status >= 200 && res.status < 300) {
          const at = this.now();
          const recorded = await this.store.finishAttempt(item.id, {
            status: 'delivered',
            attempts: item.attempts + 1,
            nextAttemptAt: item.nextAttemptAt,
            statusCode: res.status,
            error: null,
            deliveredAt: at,
            attempt: attemptOf(item, startedAt, 'delivered', res.status, null),
            claimedAt: item.claimedAt,
            lostClaims: 0,
          });
          if (!recorded) continue;
          await this.store.resetEndpointFailures(item.endpointId);
          delivered += 1;
          continue;
        }
        const err = res.status >= 300 && res.status < 400 ? `webhook_redirect_not_followed (HTTP ${res.status})` : `HTTP ${res.status}`;
        await fail(item, startedAt, res.status, err);
      }
    } finally {
      // A pass that stops part-way lets go of the claims it never reached, so they are not counted lost. The item it
      // stopped on keeps its claim: it may have been sent, and the next claim counts it.
      for (const left of due.slice(reached)) await this.store.releaseClaim(left.id, left.claimedAt).catch(() => undefined);
    }

    return { delivered, failed, unknown, disabled, ...converted, ...(unreadable > 0 ? { unreadable } : {}) };
  }
}
export { MERCHANT_WEBHOOK_EVENT_TYPES };
