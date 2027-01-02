import { randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import type { ChannelId, RefusalCode } from './channels/channel.js';

export type DeliveryStatus = 'pending' | 'accepted' | 'refused' | 'failed' | 'abandoned';

const DEFAULT_CLAIM_LEASE_MS = 15_000;

const BUS_ACK_WAIT_MS = 30_000;

const CLAIM_LEASE_ACK_SLACK_MS = 5_000;

const MAX_GATEWAY_TIMEOUT_MS = BUS_ACK_WAIT_MS - CLAIM_LEASE_ACK_SLACK_MS;

export function claimLeaseMsFromGatewayTimeout(gatewayTimeoutMs: number): number {
  const fromTimeout = Math.max(1, Math.floor(gatewayTimeoutMs) * 2);
  return Math.min(fromTimeout, MAX_GATEWAY_TIMEOUT_MS);
}

export const DELIVERY_REAP_INTERVAL_MS = 60_000;

const STUCK_PENDING_GRACE_MS = 5 * 30_000;

export interface ReapExhaustedOptions {
  readonly stuckGraceMs?: number;
}

export interface DeliveryRecord {
  id: string;
  notificationId: string;
  channel: ChannelId;
  status: DeliveryStatus;
  attempts: number;
  attemptedAt: Date | null;
  acceptedAt: Date | null;
  leaseUntil: Date | null;
  refusalCode: RefusalCode | null;
  detail: string | null;
  reference: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ChannelTarget {
  userId: string;
  channel: ChannelId;
  address: string;
  locale: string;
  verifiedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  /** Of push, in `list`: every device that said yes and hears us, the newest first. The row itself is the one that was asked last. */
  devices?: readonly string[];
  /** Of push: the sign-in this device hears for. It ends with it (`device-hearing.ts`). Null: it hasn't said which yet, and hears nothing. */
  signIn?: string | null;
}

/** So many devices of one person hear us. A further yes ends the oldest. */
const DEVICES_MOST = 10;

export type ClaimResult =
  | { claimed: true; id: string; attempt: number }
  | {
      claimed: false;
      reason: 'already_accepted' | 'terminal' | 'exhausted' | 'in_flight' | 'receipt_pending';
      record: DeliveryRecord;
    };

export interface SettleInput {
  id: string;
  attempt: number;
  status: Exclude<DeliveryStatus, 'pending'>;
  refusalCode?: RefusalCode | null;
  detail?: string | null;
  reference?: string | null;
  attempted: boolean;
}

export interface NoteReceiptInput {
  id: string;
  attempt: number;
  reference: string | null;
}

export interface DeliveryStore {
  claim(notificationId: string, channel: ChannelId, maxAttempts: number): Promise<ClaimResult>;
  noteReceipt(input: NoteReceiptInput): Promise<void>;
  settle(input: SettleInput): Promise<void>;
  wait(notificationId: string, channel: ChannelId, code: RefusalCode, detail?: string | null): Promise<DeliveryRecord>;
  listForNotification(notificationId: string): Promise<DeliveryRecord[]>;
  listRecent(limit: number, status?: DeliveryStatus): Promise<DeliveryRecord[]>;
  reapExhausted(maxAttempts: number, opts?: ReapExhaustedOptions): Promise<number>;
}

export interface UpsertTargetInput {
  userId: string;
  channel: ChannelId;
  address: string;
  locale: string;
  verifyTokenHash: string;
  verifyExpiresAt: Date;
  /** Of push: the sign-in of the browser that asks. */
  signIn?: string | null;
}

export interface TargetStore {
  upsert(input: UpsertTargetInput): Promise<ChannelTarget>;
  list(userId: string): Promise<ChannelTarget[]>;
  /** One row for each confirmed address. Push has one for each device, the newest yes first. */
  verified(userId: string): Promise<ChannelTarget[]>;
  unverifiedChannels(userId: string): Promise<readonly ChannelId[]>;
  markVerified(userId: string, channel: ChannelId, tokenHash: string, now: Date): Promise<boolean>;
  /** `device`: only this one of their push devices, by the name `deviceOf` gives it. */
  remove(userId: string, channel: ChannelId, device?: string): Promise<boolean>;
  removeIfAddress(userId: string, channel: ChannelId, address: string): Promise<boolean>;
  /** This push device of theirs hears for this sign-in from now on. False: it isn't one of theirs. */
  keepDevice(userId: string, device: string, signIn: string): Promise<boolean>;
  /** Ends every push device that hears for one of these sign-ins. */
  endSignIns(userId: string, signIns: readonly string[]): Promise<void>;
  /** What was confirmed and is gone since, for seven days, without what stands again or belongs to somebody else now. The tables keep it themselves. */
  left(userId: string): Promise<ChannelTarget[]>;
}
const LEFT_MS = 7 * 86_400_000;

/** Extract the Web Push endpoint URL from a JSON subscription target, or null when not a JSON subscription. */
export function extractPushEndpoint(address: string): string | null {
  const trimmed = address.trim();
  if (!trimmed.startsWith('{')) return null;
  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const endpoint: unknown = Reflect.get(parsed, 'endpoint');
      if (typeof endpoint === 'string' && endpoint.trim().length > 0) return endpoint.trim();
    }
  } catch {}
  return null;
}

/** What a push device is known by. New keys on the same endpoint are still the same device. */
export const deviceOf = (address: string): string => extractPushEndpoint(address) ?? address;

/**
 * What somebody is told of push: the address asked last, and who hears us. Once that one is gone, the newest device stands for the rest. A device that
 * hasn't said which sign-in it is in hears nothing, so it isn't named.
 */
function withDevices(asked: readonly ChannelTarget[], confirmed: readonly ChannelTarget[]): ChannelTarget[] {
  const hear = confirmed.filter((one) => one.signIn);
  const devices = hear.map((one) => deviceOf(one.address));
  const push =
    asked.find((one) => one.channel === 'push' && (one.verifiedAt === null || devices.includes(deviceOf(one.address)))) ?? hear[0];
  return [...asked.filter((one) => one.channel !== 'push'), ...(push ? [{ ...push, devices }] : [])].sort((a, b) =>
    a.channel.localeCompare(b.channel),
  );
}

function deliveryKey(notificationId: string, channel: ChannelId): string {
  return `${notificationId}\0${channel}`;
}

export class MemoryDeliveryStore implements DeliveryStore {
  private readonly byKey = new Map<string, DeliveryRecord>();
  private readonly byId = new Map<string, DeliveryRecord>();
  private readonly leaseMs: number;
  private readonly now: () => Date;

  constructor(opts: { leaseMs?: number; now?: () => Date } = {}) {
    this.leaseMs = opts.leaseMs ?? DEFAULT_CLAIM_LEASE_MS;
    this.now = opts.now ?? (() => new Date());
  }

  async claim(notificationId: string, channel: ChannelId, maxAttempts: number): Promise<ClaimResult> {
    const key = deliveryKey(notificationId, channel);
    const existing = this.byKey.get(key);
    const now = this.now();
    const leaseUntil = new Date(now.getTime() + this.leaseMs);

    if (!existing) {
      const record: DeliveryRecord = {
        id: randomUUID(),
        notificationId,
        channel,
        status: 'pending',
        attempts: 1,
        attemptedAt: null,
        acceptedAt: null,
        leaseUntil,
        refusalCode: null,
        detail: null,
        reference: null,
        createdAt: now,
        updatedAt: now,
      };
      this.byKey.set(key, record);
      this.byId.set(record.id, record);
      return { claimed: true, id: record.id, attempt: 1 };
    }

    if (existing.status === 'accepted') return { claimed: false, reason: 'already_accepted', record: existing };
    if (existing.status === 'refused' || existing.status === 'abandoned') {
      return { claimed: false, reason: 'terminal', record: existing };
    }

    if (existing.status === 'pending' && existing.attemptedAt != null) {
      return { claimed: false, reason: 'receipt_pending', record: existing };
    }

    if (existing.status === 'pending' && existing.leaseUntil != null && existing.leaseUntil.getTime() > now.getTime()) {
      return { claimed: false, reason: 'in_flight', record: existing };
    }

    if (existing.attempts >= maxAttempts) {
      existing.status = 'abandoned';
      existing.refusalCode = 'channel.attempts_exhausted';
      existing.leaseUntil = null;
      existing.updatedAt = now;
      return { claimed: false, reason: 'exhausted', record: existing };
    }

    existing.attempts += 1;
    existing.status = 'pending';
    existing.attemptedAt = null;
    existing.refusalCode = null;
    existing.leaseUntil = leaseUntil;
    existing.updatedAt = now;
    return { claimed: true, id: existing.id, attempt: existing.attempts };
  }

  async wait(notificationId: string, channel: ChannelId, code: RefusalCode, detail: string | null = null): Promise<DeliveryRecord> {
    const key = deliveryKey(notificationId, channel);
    const existing = this.byKey.get(key);
    if (existing) return { ...existing };
    const now = this.now();
    const record: DeliveryRecord = {
      id: randomUUID(),
      notificationId,
      channel,
      status: 'pending',
      attempts: 0,
      attemptedAt: null,
      acceptedAt: null,
      leaseUntil: null,
      refusalCode: code,
      detail,
      reference: null,
      createdAt: now,
      updatedAt: now,
    };
    this.byKey.set(key, record);
    this.byId.set(record.id, record);
    return { ...record };
  }

  async noteReceipt(input: NoteReceiptInput): Promise<void> {
    const record = this.byId.get(input.id);
    if (!record) return;
    if (record.attempts !== input.attempt) return;
    if (record.status !== 'pending') return;
    const now = this.now();
    record.reference = input.reference;
    if (record.attemptedAt == null) record.attemptedAt = now;
    record.updatedAt = now;
  }

  async settle(input: SettleInput): Promise<void> {
    const record = this.byId.get(input.id);
    if (!record) return;
    if (record.attempts !== input.attempt) return;
    if (record.status !== 'pending') return;
    const now = this.now();
    record.status = input.status;
    record.refusalCode = input.refusalCode ?? null;
    record.detail = input.detail ?? null;
    record.reference = input.reference ?? null;
    if (input.attempted) record.attemptedAt = now;
    record.acceptedAt = input.status === 'accepted' ? now : null;
    record.leaseUntil = null;
    record.updatedAt = now;
  }

  async listForNotification(notificationId: string): Promise<DeliveryRecord[]> {
    return [...this.byId.values()].filter((r) => r.notificationId === notificationId).sort((a, b) => a.channel.localeCompare(b.channel));
  }

  async listRecent(limit: number, status?: DeliveryStatus): Promise<DeliveryRecord[]> {
    const cap = Math.max(0, Math.min(Math.floor(limit), 500));
    if (cap === 0) return [];
    return [...this.byId.values()]
      .filter((row) => status === undefined || row.status === status)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, cap);
  }

  async reapExhausted(maxAttempts: number, opts: ReapExhaustedOptions = {}): Promise<number> {
    const now = this.now();
    const graceMs = opts.stuckGraceMs ?? STUCK_PENDING_GRACE_MS;
    let retired = 0;
    for (const record of this.byId.values()) {
      const decision = reapDecision(record, maxAttempts, now, graceMs);
      if (!decision.reaped) continue;
      record.status = 'abandoned';
      record.refusalCode = decision.reason;
      record.leaseUntil = null;
      record.updatedAt = now;
      retired += 1;
    }
    return retired;
  }
}

export type ReapDecision =
  { readonly reaped: true; readonly reason: 'channel.attempts_exhausted' | 'channel.delivery_stuck' } | { readonly reaped: false };

function reapDecision(
  record: Pick<DeliveryRecord, 'status' | 'attempts' | 'leaseUntil' | 'updatedAt'> & {
    readonly attemptedAt?: Date | null;
  },
  maxAttempts: number,
  now: Date,
  stuckGraceMs: number = STUCK_PENDING_GRACE_MS,
): ReapDecision {
  if (record.status !== 'pending' && record.status !== 'failed') return { reaped: false };

  if (record.status === 'pending' && record.attemptedAt != null) return { reaped: false };

  const nowMs = now.getTime();
  const leaseLive = record.status === 'pending' && record.leaseUntil !== null && record.leaseUntil.getTime() > nowMs;
  if (leaseLive) return { reaped: false };

  if (record.attempts >= maxAttempts) {
    return { reaped: true, reason: 'channel.attempts_exhausted' };
  }

  if (record.status !== 'pending') return { reaped: false };
  if (record.attempts < 1) return { reaped: false };

  const deadSinceMs = record.leaseUntil !== null ? record.leaseUntil.getTime() : record.updatedAt.getTime();
  if (nowMs - deadSinceMs >= stuckGraceMs) {
    return { reaped: true, reason: 'channel.delivery_stuck' };
  }
  return { reaped: false };
}

export class MemoryTargetStore implements TargetStore {
  private readonly rows = new Map<string, ChannelTarget & { verifyTokenHash: string | null; verifyExpiresAt: Date | null }>();
  /** Every push device that said yes, the newest last. */
  private confirmed: ChannelTarget[] = [];
  private gone: ChannelTarget[] = [];

  constructor(private readonly now: () => Date = () => new Date()) {}

  /** As the triggers of `left_ways` do it. */
  private keepLeft(all: readonly ChannelTarget[]): void {
    const at = this.now();
    for (const one of all) {
      if (one.verifiedAt === null || (one.channel === 'push' && !one.signIn)) continue;
      this.gone = this.gone.filter(
        (d) => d.userId !== one.userId || d.channel !== one.channel || deviceOf(d.address) !== deviceOf(one.address),
      );
      this.gone.push({ ...one, updatedAt: at });
    }
  }

  async left(userId: string): Promise<ChannelTarget[]> {
    const stands = await this.verified(userId);
    const since = this.now().getTime() - LEFT_MS;
    return this.gone.filter(
      (d) =>
        d.userId === userId &&
        d.updatedAt.getTime() > since &&
        !stands.some((one) => one.channel === d.channel && deviceOf(one.address) === deviceOf(d.address)),
    );
  }

  private key(userId: string, channel: ChannelId): string {
    return `${userId}\0${channel}`;
  }

  async upsert(input: UpsertTargetInput): Promise<ChannelTarget> {
    const now = new Date();
    const key = this.key(input.userId, input.channel);
    const existing = this.rows.get(key);
    const stands =
      input.channel === 'push' ? this.confirmed.find((d) => d.userId === input.userId && d.address === input.address) : existing;
    const row = {
      userId: input.userId,
      channel: input.channel,
      address: input.address,
      locale: input.locale,
      verifiedAt: stands && stands.address === input.address ? stands.verifiedAt : null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      verifyTokenHash: input.verifyTokenHash,
      verifyExpiresAt: input.verifyExpiresAt,
      signIn: input.signIn ?? null,
    };
    if (input.channel !== 'push' && existing && existing.address !== input.address) this.keepLeft([stripSecrets(existing)]);
    this.rows.set(key, row);
    return stripSecrets(row);
  }

  async list(userId: string): Promise<ChannelTarget[]> {
    return withDevices(this.asked(userId), this.devices(userId));
  }

  all(): ChannelTarget[] {
    return [...this.rows.values()].map(stripSecrets);
  }

  private asked(userId: string): ChannelTarget[] {
    return this.all().filter((r) => r.userId === userId);
  }

  private devices(userId: string): ChannelTarget[] {
    return this.confirmed.filter((d) => d.userId === userId).reverse();
  }

  async verified(userId: string): Promise<ChannelTarget[]> {
    return [...this.asked(userId).filter((r) => r.channel !== 'push' && r.verifiedAt !== null), ...this.devices(userId)];
  }

  async unverifiedChannels(userId: string): Promise<readonly ChannelId[]> {
    const push = this.devices(userId).length > 0;
    return this.asked(userId)
      .filter((r) => r.verifiedAt === null && !(r.channel === 'push' && push))
      .map((r) => r.channel);
  }

  async markVerified(userId: string, channel: ChannelId, tokenHash: string, now: Date): Promise<boolean> {
    const row = this.rows.get(this.key(userId, channel));
    if (!row || row.verifyTokenHash === null || row.verifyExpiresAt === null) return false;
    if (row.verifyTokenHash !== tokenHash || row.verifyExpiresAt.getTime() < now.getTime()) return false;
    row.verifiedAt = now;
    row.updatedAt = now;
    row.verifyTokenHash = null;
    row.verifyExpiresAt = null;
    if (channel === 'push') {
      // A push subscription belongs to the device: once a new user confirms it, it is stripped from any prior user.
      const device = deviceOf(row.address);
      for (const [key, other] of this.rows.entries()) {
        if (other.channel === 'push' && other.userId !== userId && deviceOf(other.address) === device) this.rows.delete(key);
      }
      this.confirmed = [...this.confirmed.filter((d) => deviceOf(d.address) !== device), stripSecrets(row)];
      const over = this.devices(userId).slice(DEVICES_MOST);
      this.confirmed = this.confirmed.filter((d) => !over.includes(d));
      this.gone = this.gone.filter((d) => d.channel !== 'push' || deviceOf(d.address) !== device);
      this.keepLeft(over);
    }
    return true;
  }

  async remove(userId: string, channel: ChannelId, device?: string): Promise<boolean> {
    const named = (one: ChannelTarget) => device === undefined || deviceOf(one.address) === device;
    return this.drop(userId, channel, named);
  }

  async removeIfAddress(userId: string, channel: ChannelId, address: string): Promise<boolean> {
    return this.drop(userId, channel, (one) => one.address === address);
  }

  async keepDevice(userId: string, device: string, signIn: string): Promise<boolean> {
    const own = (one: ChannelTarget) => one.userId === userId && one.channel === 'push' && deviceOf(one.address) === device;
    if (!this.confirmed.some(own)) return false;
    this.confirmed = this.confirmed.map((one) => (own(one) ? { ...one, signIn } : one));
    for (const row of this.rows.values()) if (own(row)) row.signIn = signIn;
    return true;
  }

  async endSignIns(userId: string, signIns: readonly string[]): Promise<void> {
    this.drop(userId, 'push', (one) => one.signIn != null && signIns.includes(one.signIn));
  }

  private drop(userId: string, channel: ChannelId, which: (one: ChannelTarget) => boolean): boolean {
    const key = this.key(userId, channel);
    const row = this.rows.get(key);
    const stood = this.confirmed.length;
    if (channel === 'push') this.keepLeft(this.confirmed.filter((d) => d.userId === userId && which(d)));
    else if (row && which(row)) this.keepLeft([stripSecrets(row)]);
    if (channel === 'push') this.confirmed = this.confirmed.filter((d) => d.userId !== userId || !which(d));
    return (!!row && which(row) && this.rows.delete(key)) || this.confirmed.length < stood;
  }
}

function stripSecrets(row: ChannelTarget & { verifyTokenHash: string | null; verifyExpiresAt: Date | null }): ChannelTarget {
  return {
    userId: row.userId,
    channel: row.channel,
    address: row.address,
    locale: row.locale,
    verifiedAt: row.verifiedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    signIn: row.signIn ?? null,
  };
}

type DeliveryPgRow = {
  id: string;
  notification_id: string;
  channel: ChannelId;
  status: DeliveryStatus;
  attempts: number;
  attempted_at: Date | null;
  accepted_at: Date | null;
  lease_until: Date | null;
  refusal_code: RefusalCode | null;
  detail: string | null;
  reference: string | null;
  created_at: Date;
  updated_at: Date;
};

function fromDeliveryPg(row: DeliveryPgRow): DeliveryRecord {
  return {
    id: row.id,
    notificationId: row.notification_id,
    channel: row.channel,
    status: row.status,
    attempts: Number(row.attempts),
    attemptedAt: row.attempted_at,
    acceptedAt: row.accepted_at,
    leaseUntil: row.lease_until,
    refusalCode: row.refusal_code,
    detail: row.detail,
    reference: row.reference,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export class PostgresDeliveryStore implements DeliveryStore {
  private readonly leaseMs: number;

  constructor(
    private readonly sql: Sql,
    opts: { leaseMs?: number } = {},
  ) {
    this.leaseMs = opts.leaseMs ?? DEFAULT_CLAIM_LEASE_MS;
  }

  async claim(notificationId: string, channel: ChannelId, maxAttempts: number): Promise<ClaimResult> {
    const leaseSeconds = Math.max(1, Math.ceil(this.leaseMs / 1000));
    return this.sql.begin(async (tx): Promise<ClaimResult> => {
      const claimed = await tx<DeliveryPgRow[]>`
      INSERT INTO notify.deliveries (notification_id, channel, status, attempts, lease_until)
      VALUES (${notificationId}, ${channel}, 'pending', 1, now() + (${leaseSeconds}::text || ' seconds')::interval)
      ON CONFLICT (notification_id, channel) DO UPDATE
        SET attempts = notify.deliveries.attempts + 1,
            status = 'pending',
            attempted_at = NULL,
            -- A waiting row (vendor.email) being claimed is no longer waiting on that.
            refusal_code = NULL,
            lease_until = now() + (${leaseSeconds}::text || ' seconds')::interval,
            updated_at = now()
        WHERE notify.deliveries.attempts < ${maxAttempts}
          -- A pending row with attempted_at already holds a receipt. Reclaiming
          -- it would deliver again. Failed rows still match: their status is
          -- not pending. The SET clears attempted_at so a new attempt does not
          -- inherit the previous try's timestamp.
          AND NOT (
            notify.deliveries.status = 'pending'
            AND notify.deliveries.attempted_at IS NOT NULL
          )
          AND (
            notify.deliveries.status = 'failed'
            OR (
              notify.deliveries.status = 'pending'
              AND (
                notify.deliveries.lease_until IS NULL
                OR notify.deliveries.lease_until <= now()
              )
            )
          )
      RETURNING id, notification_id, channel, status, attempts, attempted_at, accepted_at, lease_until, refusal_code, detail, reference, created_at, updated_at
    `;

      if (claimed.length > 0) {
        const row = fromDeliveryPg(claimed[0]!);
        return { claimed: true, id: row.id, attempt: row.attempts };
      }

      const retired = await tx<DeliveryPgRow[]>`
      UPDATE notify.deliveries
         SET status = 'abandoned',
             refusal_code = 'channel.attempts_exhausted',
             lease_until = NULL,
             updated_at = now()
       WHERE notification_id = ${notificationId}
         AND channel = ${channel}
         AND attempts >= ${maxAttempts}
         AND NOT (status = 'pending' AND attempted_at IS NOT NULL)
         AND (
           status = 'failed'
           OR (
             status = 'pending'
             AND (lease_until IS NULL OR lease_until <= now())
           )
         )
      RETURNING id, notification_id, channel, status, attempts, attempted_at, accepted_at, lease_until, refusal_code, detail, reference, created_at, updated_at
    `;
      if (retired.length > 0) return { claimed: false, reason: 'exhausted', record: fromDeliveryPg(retired[0]!) };

      const current = await tx<(DeliveryPgRow & { lease_live: boolean })[]>`
      SELECT id, notification_id, channel, status, attempts, attempted_at, accepted_at, lease_until, refusal_code, detail, reference, created_at, updated_at,
             (status = 'pending' AND lease_until IS NOT NULL AND lease_until > now()) AS lease_live
        FROM notify.deliveries
       WHERE notification_id = ${notificationId} AND channel = ${channel}
       LIMIT 1
    `;
      const row = current[0]!;
      const record = fromDeliveryPg(row);
      if (record.status === 'pending' && record.attemptedAt != null) {
        return { claimed: false, reason: 'receipt_pending', record };
      }
      if (record.status === 'accepted') {
        return { claimed: false, reason: 'already_accepted', record };
      }
      if (row.lease_live) {
        return { claimed: false, reason: 'in_flight', record };
      }
      return { claimed: false, reason: 'terminal', record };
    });
  }

  async wait(notificationId: string, channel: ChannelId, code: RefusalCode, detail: string | null = null): Promise<DeliveryRecord> {
    const rows = await this.sql<DeliveryPgRow[]>`
      INSERT INTO notify.deliveries (notification_id, channel, status, attempts, refusal_code, detail)
      VALUES (${notificationId}, ${channel}, 'pending', 0, ${code}, ${detail})
      ON CONFLICT (notification_id, channel) DO UPDATE SET notification_id = notify.deliveries.notification_id
      RETURNING id, notification_id, channel, status, attempts, attempted_at, accepted_at, lease_until, refusal_code, detail, reference, created_at, updated_at
    `;
    return fromDeliveryPg(rows[0]!);
  }

  async noteReceipt(input: NoteReceiptInput): Promise<void> {
    await this.sql`
      UPDATE notify.deliveries
         SET reference = ${input.reference},
             attempted_at = COALESCE(attempted_at, now()),
             updated_at = now()
       WHERE id = ${input.id}
         AND status = 'pending'
         AND attempts = ${input.attempt}
    `;
  }

  async settle(input: SettleInput): Promise<void> {
    await this.sql`
      UPDATE notify.deliveries
         SET status = ${input.status},
             refusal_code = ${input.refusalCode ?? null},
             detail = ${input.detail ?? null},
             reference = ${input.reference ?? null},
             attempted_at = CASE WHEN ${input.attempted} THEN now() ELSE attempted_at END,
             accepted_at = CASE WHEN ${input.status === 'accepted'} THEN now() ELSE NULL END,
             lease_until = NULL,
             updated_at = now()
       WHERE id = ${input.id}
         AND status = 'pending'
         AND attempts = ${input.attempt}
    `;
  }

  async listForNotification(notificationId: string): Promise<DeliveryRecord[]> {
    const rows = await this.sql<DeliveryPgRow[]>`
      SELECT id, notification_id, channel, status, attempts, attempted_at, accepted_at, lease_until, refusal_code, detail, reference, created_at, updated_at FROM notify.deliveries
       WHERE notification_id = ${notificationId}
       ORDER BY channel ASC
    `;
    return rows.map(fromDeliveryPg);
  }

  async listRecent(limit: number, status?: DeliveryStatus): Promise<DeliveryRecord[]> {
    const cap = Math.max(0, Math.min(Math.floor(limit), 500));
    if (cap === 0) return [];
    const rows = await this.sql<DeliveryPgRow[]>`
      SELECT id, notification_id, channel, status, attempts, attempted_at, accepted_at, lease_until, refusal_code, detail, reference, created_at, updated_at FROM notify.deliveries
       WHERE ${status === undefined ? this.sql`TRUE` : this.sql`status = ${status}`}
       ORDER BY updated_at DESC, id ASC
       LIMIT ${cap}
    `;
    return rows.map(fromDeliveryPg);
  }

  async reapExhausted(maxAttempts: number, opts: ReapExhaustedOptions = {}): Promise<number> {
    const graceSeconds = Math.max(1, Math.ceil((opts.stuckGraceMs ?? STUCK_PENDING_GRACE_MS) / 1000));
    const rows = await this.sql<{ id: string }[]>`
      UPDATE notify.deliveries
         SET status = 'abandoned',
             refusal_code = CASE
               WHEN attempts >= ${maxAttempts} THEN 'channel.attempts_exhausted'
               ELSE 'channel.delivery_stuck'
             END,
             lease_until = NULL,
             updated_at = now()
       WHERE NOT (status = 'pending' AND attempted_at IS NOT NULL)
         AND (
           -- Arm 1: attempts spent, nobody mid-send
           (
             attempts >= ${maxAttempts}
             AND (
               status = 'failed'
               OR (status = 'pending' AND (lease_until IS NULL OR lease_until <= now()))
             )
           )
           OR
           -- Arm 2: pending, claimed at least once, lease dead past bus window
           (
             status = 'pending'
             AND attempts >= 1
             AND attempts < ${maxAttempts}
             AND (
               (lease_until IS NOT NULL AND lease_until <= now() - (${graceSeconds}::text || ' seconds')::interval)
               OR (lease_until IS NULL AND updated_at <= now() - (${graceSeconds}::text || ' seconds')::interval)
             )
           )
         )
      RETURNING id
    `;
    return rows.length;
  }
}

type TargetPgRow = {
  user_id: string;
  channel: ChannelId;
  address: string;
  locale: string;
  verified_at: Date | null;
  created_at: Date;
  updated_at: Date;
  sign_in?: string | null;
};

function fromTargetPg(row: TargetPgRow): ChannelTarget {
  return {
    userId: row.user_id,
    channel: row.channel,
    address: row.address,
    locale: row.locale,
    verifiedAt: row.verified_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(row.sign_in === undefined ? {} : { signIn: row.sign_in }),
  };
}

export class PostgresTargetStore implements TargetStore {
  constructor(private readonly sql: Sql) {}

  async upsert(input: UpsertTargetInput): Promise<ChannelTarget> {
    const rows = await this.sql<TargetPgRow[]>`
      INSERT INTO notify.channel_targets (user_id, channel, address, locale, verify_token_hash, verify_expires_at, sign_in)
      VALUES (${input.userId}, ${input.channel}, ${input.address}, ${input.locale}, ${input.verifyTokenHash}, ${input.verifyExpiresAt}, ${input.signIn ?? null})
      ON CONFLICT (user_id, channel) DO UPDATE
        SET address = EXCLUDED.address,
            locale = EXCLUDED.locale,
            verify_token_hash = EXCLUDED.verify_token_hash,
            verify_expires_at = EXCLUDED.verify_expires_at,
            sign_in = EXCLUDED.sign_in,
            verified_at = CASE
              WHEN EXCLUDED.channel = 'push' THEN (
                SELECT d.confirmed_at FROM notify.push_devices d WHERE d.user_id = EXCLUDED.user_id AND d.address = EXCLUDED.address
              )
              WHEN notify.channel_targets.address = EXCLUDED.address THEN notify.channel_targets.verified_at
              ELSE NULL
            END,
            updated_at = now()
      RETURNING user_id, channel, address, locale, verified_at, created_at, updated_at
    `;
    return fromTargetPg(rows[0]!);
  }

  async list(userId: string): Promise<ChannelTarget[]> {
    const [rows, devices] = await Promise.all([
      this.sql<TargetPgRow[]>`
        SELECT user_id, channel, address, locale, verified_at, created_at, updated_at FROM notify.channel_targets
         WHERE user_id = ${userId}
      `,
      this.devices(userId),
    ]);
    return withDevices(rows.map(fromTargetPg), devices);
  }

  async verified(userId: string): Promise<ChannelTarget[]> {
    const [rows, devices] = await Promise.all([
      this.sql<TargetPgRow[]>`
        SELECT user_id, channel, address, locale, verified_at, created_at, updated_at FROM notify.channel_targets
         WHERE user_id = ${userId} AND verified_at IS NOT NULL AND channel <> 'push'
         ORDER BY channel ASC
      `,
      this.devices(userId),
    ]);
    return [...rows.map(fromTargetPg), ...devices];
  }

  private async devices(userId: string): Promise<ChannelTarget[]> {
    const rows = await this.sql<TargetPgRow[]>`
      SELECT user_id, 'push' AS channel, address, locale, confirmed_at AS verified_at, confirmed_at AS created_at, confirmed_at AS updated_at, sign_in
        FROM notify.push_devices
       WHERE user_id = ${userId}
       ORDER BY confirmed_at DESC, device ASC
    `;
    return rows.map(fromTargetPg);
  }

  async unverifiedChannels(userId: string): Promise<readonly ChannelId[]> {
    const rows = await this.sql<{ channel: ChannelId }[]>`
      SELECT channel FROM notify.channel_targets t
       WHERE user_id = ${userId} AND verified_at IS NULL
         AND NOT (channel = 'push' AND EXISTS (SELECT 1 FROM notify.push_devices d WHERE d.user_id = t.user_id))
       ORDER BY channel ASC
    `;
    return rows.map((r) => r.channel);
  }

  async markVerified(userId: string, channel: ChannelId, tokenHash: string, now: Date): Promise<boolean> {
    return await this.sql.begin(async (tx) => {
      const rows = await tx<Array<{ user_id: string; address: string; locale: string; sign_in: string | null }>>`
        UPDATE notify.channel_targets
           SET verified_at = ${now}, verify_token_hash = NULL, verify_expires_at = NULL, updated_at = now()
         WHERE user_id = ${userId}
           AND channel = ${channel}
           AND verify_token_hash = ${tokenHash}
           AND verify_expires_at > ${now}
        RETURNING user_id, address, locale, sign_in
      `;
      const verified = rows[0];
      if (!verified) return false;
      if (channel === 'push') {
        const endpoint = extractPushEndpoint(verified.address);
        await tx`
          DELETE FROM notify.channel_targets
           WHERE channel = 'push'
             AND user_id <> ${userId}
             AND address = ${verified.address}
        `;
        if (endpoint !== null) {
          const candidates = await tx<Array<{ user_id: string; address: string }>>`
            SELECT user_id, address FROM notify.channel_targets
             WHERE channel = 'push'
               AND user_id <> ${userId}
               AND position(${endpoint} in address) > 0
          `;
          for (const candidate of candidates) {
            if (deviceOf(candidate.address) === endpoint) {
              await tx`
                DELETE FROM notify.channel_targets
                 WHERE user_id = ${candidate.user_id}
                   AND channel = 'push'
                   AND address = ${candidate.address}
              `;
            }
          }
        }
        const device = deviceOf(verified.address);
        await tx`DELETE FROM notify.push_devices WHERE device = ${device} AND user_id <> ${userId}`;
        await tx`
          INSERT INTO notify.push_devices (user_id, device, address, locale, confirmed_at, sign_in)
          VALUES (${userId}, ${device}, ${verified.address}, ${verified.locale}, ${now}, ${verified.sign_in})
          ON CONFLICT (user_id, device) DO UPDATE
            SET address = EXCLUDED.address, locale = EXCLUDED.locale, confirmed_at = EXCLUDED.confirmed_at, sign_in = EXCLUDED.sign_in
        `;
        await tx`
          DELETE FROM notify.push_devices
           WHERE user_id = ${userId}
             AND device NOT IN (
               SELECT device FROM notify.push_devices WHERE user_id = ${userId} ORDER BY confirmed_at DESC, device ASC LIMIT ${DEVICES_MOST}
             )
        `;
      }
      return true;
    });
  }

  async remove(userId: string, channel: ChannelId, device?: string): Promise<boolean> {
    if (device !== undefined) return channel === 'push' && this.dropDevice(userId, (address) => deviceOf(address) === device);
    return this.sql.begin(async (tx) => {
      const rows = await tx<Array<{ user_id: string }>>`
        DELETE FROM notify.channel_targets WHERE user_id = ${userId} AND channel = ${channel} RETURNING user_id
      `;
      const gone = channel === 'push' ? await tx`DELETE FROM notify.push_devices WHERE user_id = ${userId} RETURNING device` : [];
      return rows.length + gone.length > 0;
    });
  }

  async removeIfAddress(userId: string, channel: ChannelId, address: string): Promise<boolean> {
    if (channel === 'push') return this.dropDevice(userId, (one) => one === address);
    const rows = await this.sql<Array<{ user_id: string }>>`
      DELETE FROM notify.channel_targets
       WHERE user_id = ${userId} AND channel = ${channel} AND address = ${address}
      RETURNING user_id
    `;
    return rows.length > 0;
  }

  async keepDevice(userId: string, device: string, signIn: string): Promise<boolean> {
    return this.sql.begin(async (tx) => {
      const [kept] = await tx<Array<{ address: string }>>`
        UPDATE notify.push_devices SET sign_in = ${signIn} WHERE user_id = ${userId} AND device = ${device} RETURNING address
      `;
      if (!kept) return false;
      await tx`
        UPDATE notify.channel_targets SET sign_in = ${signIn}
         WHERE user_id = ${userId} AND channel = 'push' AND address = ${kept.address}
      `;
      return true;
    });
  }

  async endSignIns(userId: string, signIns: readonly string[]): Promise<void> {
    if (signIns.length === 0) return;
    await this.sql.begin(async (tx) => {
      await tx`DELETE FROM notify.push_devices WHERE user_id = ${userId} AND sign_in IN ${tx([...signIns])}`;
      await tx`DELETE FROM notify.channel_targets WHERE user_id = ${userId} AND channel = 'push' AND sign_in IN ${tx([...signIns])}`;
    });
  }

  async left(userId: string): Promise<ChannelTarget[]> {
    const rows = await this.sql<TargetPgRow[]>`
      SELECT user_id, channel, address, locale, left_at AS verified_at, left_at AS created_at, left_at AS updated_at FROM notify.left_ways w
       WHERE user_id = ${userId} AND left_at > now() - interval '7 days' AND channel <> 'telegram'
         AND NOT EXISTS (
           SELECT 1 FROM notify.channel_targets t
            WHERE t.user_id::text = w.user_id AND t.channel = w.channel AND t.address = w.address AND t.verified_at IS NOT NULL AND t.channel <> 'push'
         )
       ORDER BY left_at DESC, way ASC
    `;
    return rows.map(fromTargetPg);
  }

  /** Where it was asked last and among those that hear us, both or neither. */
  private async dropDevice(userId: string, which: (address: string) => boolean): Promise<boolean> {
    return this.sql.begin(async (tx) => {
      const held = await tx<Array<{ address: string }>>`
        SELECT address FROM notify.channel_targets WHERE user_id = ${userId} AND channel = 'push'
        UNION
        SELECT address FROM notify.push_devices WHERE user_id = ${userId}
      `;
      const gone = held.map((one) => one.address).filter(which);
      if (gone.length === 0) return false;
      await tx`DELETE FROM notify.channel_targets WHERE user_id = ${userId} AND channel = 'push' AND address IN ${tx(gone)}`;
      await tx`DELETE FROM notify.push_devices WHERE user_id = ${userId} AND address IN ${tx(gone)}`;
      return true;
    });
  }
}
