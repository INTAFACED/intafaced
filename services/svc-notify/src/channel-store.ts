import { randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import type { ChannelId, RefusalCode } from './channels/channel.js';

export type DeliveryStatus =
  | 'pending'
  | 'accepted'
  | 'refused'
  | 'failed'
  | 'abandoned';

const DEFAULT_CLAIM_LEASE_MS = 15_000;

const BUS_ACK_WAIT_MS = 30_000;

const CLAIM_LEASE_ACK_SLACK_MS = 5_000;

export const MAX_GATEWAY_TIMEOUT_MS = BUS_ACK_WAIT_MS - CLAIM_LEASE_ACK_SLACK_MS;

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
}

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

export class OwnedRecentCursorError extends Error {
  readonly code = 'notify.recent_deliveries_cursor_invalid' as const;

  constructor() {
    super('notify.recent_deliveries_cursor_invalid');
    this.name = 'OwnedRecentCursorError';
  }
}

export interface OwnedRecentQuery {
  readonly userId: string;
  readonly limit: number;
  readonly beforeId: string | null;
  readonly belongsTo?: (notificationId: string) => Promise<boolean>;
}

export interface DeliveryStore {
  claim(notificationId: string, channel: ChannelId, maxAttempts: number): Promise<ClaimResult>;
  noteReceipt(input: NoteReceiptInput): Promise<void>;
  settle(input: SettleInput): Promise<void>;
  wait(notificationId: string, channel: ChannelId, code: RefusalCode, detail?: string | null): Promise<DeliveryRecord>;
  listForNotification(notificationId: string): Promise<DeliveryRecord[]>;
  listRecent(limit: number, status?: DeliveryStatus): Promise<DeliveryRecord[]>;
  aggregate(): Promise<{ total: number; byStatus: Record<DeliveryStatus, number>; byChannel: Record<string, number> }>;
  listOwnedRecent(query: OwnedRecentQuery): Promise<DeliveryRecord[]>;
  /**
   * Retire rows that have run out of attempts — or out of anyone who will try —
   * and that nobody owns.
   *
   * WHY THIS EXISTS AS A SWEEP AND NOT ONLY INSIDE `claim`
   *
   * `abandoned` used to be written in exactly one place: the retire branch of
   * `claim`, reached when a LATER bus redelivery finds the row out of attempts.
   * That branch depends on there being a later redelivery, and there is not
   * always one. `max_deliver` is 5 and `NOTIFY_MAX_DELIVERY_ATTEMPTS` may be
   * configured up to 5 — the README's env table says "1–5, at or below the bus
   * maxDeliver" — so the delivery that spends the last attempt can be the same
   * one JetStream then parks. No sixth message arrives, `claim` is never called
   * again for that pair, and the row stays `pending` forever.
   *
   * README: "After NOTIFY_MAX_DELIVERY_ATTEMPTS the row is `abandoned` rather
   * than left looking like it is still being retried." `notify.deliveries` is
   * user-facing on purpose — a margin call's own recipient reads it — so a row
   * that says `pending` while nothing is retrying it is the service telling the
   * person whose collateral is at risk that help is still on the way.
   *
   * TWO ARMS (either is enough to retire)
   *
   *   1. Attempts-ceiling (what `claim` would retire on a later redelivery):
   *      `attempts >= maxAttempts` AND (settled `failed`, or `pending` with no
   *      live lease).
   *
   *   2. Stuck-pending with a dead lease past the bus redelivery window:
   *      `status = pending`, at least one claim was taken, lease is null or
   *      expired, and the lease has been dead longer than `STUCK_PENDING_GRACE_MS`
   *      (bus maxDeliver × ack_wait). This closes the hole where `in_flight`
   *      naks burn `max_deliver` without raising `attempts`, so arm 1 never
   *      fires — see `STUCK_PENDING_GRACE_MS`.
   *
   * A live lease is never touched. That row has an owner who is about to settle
   * it, possibly as `accepted`.
   *
   * Returns the number of rows retired. Never sends, never acks, never writes
   * `accepted_at`: this only ever moves a row from "still being tried" to the
   * truth, which is that it is over.
   */
  reapExhausted(maxAttempts: number, opts?: ReapExhaustedOptions): Promise<number>;
}

export interface UpsertTargetInput {
  userId: string;
  channel: ChannelId;
  address: string;
  locale: string;
  verifyTokenHash: string;
  verifyExpiresAt: Date;
}

export interface TargetStore {
  upsert(input: UpsertTargetInput): Promise<ChannelTarget>;
  list(userId: string): Promise<ChannelTarget[]>;
  verified(userId: string): Promise<ChannelTarget[]>;
  unverifiedChannels(userId: string): Promise<readonly ChannelId[]>;
  markVerified(userId: string, channel: ChannelId, tokenHash: string, now: Date): Promise<boolean>;
  remove(userId: string, channel: ChannelId): Promise<boolean>;
}

function deliveryKey(notificationId: string, channel: ChannelId): string {
  return `${notificationId}\0${channel}`;
}

function ownedNewestFirst(a: DeliveryRecord, b: DeliveryRecord): number {
  const byTime = b.createdAt.getTime() - a.createdAt.getTime();
  if (byTime !== 0) return byTime;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

function ownedRowIsOlder(row: DeliveryRecord, before: { readonly createdAt: Date; readonly id: string }): boolean {
  const time = row.createdAt.getTime();
  const bound = before.createdAt.getTime();
  if (time < bound) return true;
  if (time > bound) return false;
  return row.id < before.id;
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

  async aggregate(): Promise<{ total: number; byStatus: Record<DeliveryStatus, number>; byChannel: Record<string, number> }> {
    const byStatus: Record<DeliveryStatus, number> = { pending: 0, accepted: 0, refused: 0, failed: 0, abandoned: 0 };
    const byChannel: Record<string, number> = {};
    for (const row of this.byId.values()) {
      byStatus[row.status] += 1;
      byChannel[row.channel] = (byChannel[row.channel] ?? 0) + 1;
    }
    return { total: this.byId.size, byStatus, byChannel };
  }

  async listOwnedRecent(query: OwnedRecentQuery): Promise<DeliveryRecord[]> {
    if (!query.belongsTo) return [];
    const cap = Math.max(0, Math.floor(query.limit));
    if (cap === 0) return [];
    let cursor: DeliveryRecord | null = null;
    if (query.beforeId) {
      const row = this.byId.get(query.beforeId) ?? null;
      if (!row || row.status === 'pending' || !(await query.belongsTo(row.notificationId))) {
        throw new OwnedRecentCursorError();
      }
      cursor = row;
    }
    const rows: DeliveryRecord[] = [];
    for (const record of this.byId.values()) {
      if (record.status === 'pending') continue;
      if (cursor && !ownedRowIsOlder(record, cursor)) continue;
      if (!(await query.belongsTo(record.notificationId))) continue;
      rows.push(record);
    }
    rows.sort(ownedNewestFirst);
    return rows.slice(0, cap);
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

export function shouldReapDelivery(
  record: Pick<DeliveryRecord, 'status' | 'attempts' | 'leaseUntil' | 'updatedAt'>,
  maxAttempts: number,
  now: Date,
  stuckGraceMs: number = STUCK_PENDING_GRACE_MS,
): boolean {
  return reapDecision(record, maxAttempts, now, stuckGraceMs).reaped;
}

export class MemoryTargetStore implements TargetStore {
  private readonly rows = new Map<string, ChannelTarget & { verifyTokenHash: string | null; verifyExpiresAt: Date | null }>();

  private key(userId: string, channel: ChannelId): string {
    return `${userId}\0${channel}`;
  }

  async upsert(input: UpsertTargetInput): Promise<ChannelTarget> {
    const now = new Date();
    const key = this.key(input.userId, input.channel);
    const existing = this.rows.get(key);
    const row = {
      userId: input.userId,
      channel: input.channel,
      address: input.address,
      locale: input.locale,
      verifiedAt: existing && existing.address === input.address ? existing.verifiedAt : null,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      verifyTokenHash: input.verifyTokenHash,
      verifyExpiresAt: input.verifyExpiresAt,
    };
    this.rows.set(key, row);
    return stripSecrets(row);
  }

  async list(userId: string): Promise<ChannelTarget[]> {
    return [...this.rows.values()].filter((r) => r.userId === userId).map(stripSecrets);
  }

  all(): ChannelTarget[] {
    return [...this.rows.values()].map(stripSecrets);
  }

  async verified(userId: string): Promise<ChannelTarget[]> {
    return (await this.list(userId)).filter((r) => r.verifiedAt !== null);
  }

  async unverifiedChannels(userId: string): Promise<readonly ChannelId[]> {
    return (await this.list(userId)).filter((r) => r.verifiedAt === null).map((r) => r.channel);
  }

  async markVerified(userId: string, channel: ChannelId, tokenHash: string, now: Date): Promise<boolean> {
    const row = this.rows.get(this.key(userId, channel));
    if (!row || row.verifyTokenHash === null || row.verifyExpiresAt === null) return false;
    if (row.verifyTokenHash !== tokenHash || row.verifyExpiresAt.getTime() < now.getTime()) return false;
    row.verifiedAt = now;
    row.updatedAt = now;
    row.verifyTokenHash = null;
    row.verifyExpiresAt = null;
    return true;
  }

  async remove(userId: string, channel: ChannelId): Promise<boolean> {
    return this.rows.delete(this.key(userId, channel));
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

  async listOwnedRecent(query: OwnedRecentQuery): Promise<DeliveryRecord[]> {
    const cap = Math.max(0, Math.floor(query.limit));
    if (cap === 0) return [];
    if (query.beforeId) {
      const owned = await this.sql<{ id: string }[]>`
        SELECT c.id
          FROM notify.deliveries c
          JOIN notify.notifications cn ON cn.id = c.notification_id
         WHERE c.id = ${query.beforeId}::uuid
           AND cn.user_id = ${query.userId}
           AND c.status IN ('accepted', 'refused', 'failed', 'abandoned')
         LIMIT 1
      `;
      if (owned.length === 0) throw new OwnedRecentCursorError();
    }
    const rows = query.beforeId
      ? await this.sql<DeliveryPgRow[]>`
          SELECT d.id, d.notification_id, d.channel, d.status, d.attempts, d.attempted_at, d.accepted_at, d.lease_until,
                 d.refusal_code, d.detail, d.reference, d.created_at, d.updated_at
            FROM notify.deliveries d
            JOIN notify.notifications n ON n.id = d.notification_id
           WHERE n.user_id = ${query.userId}
             AND d.status IN ('accepted', 'refused', 'failed', 'abandoned')
             AND (d.created_at, d.id) < (
               SELECT c.created_at, c.id
                 FROM notify.deliveries c
                 JOIN notify.notifications cn ON cn.id = c.notification_id
                WHERE c.id = ${query.beforeId}::uuid
                  AND cn.user_id = ${query.userId}
             )
           ORDER BY d.created_at DESC, d.id DESC
           LIMIT ${cap}
        `
      : await this.sql<DeliveryPgRow[]>`
          SELECT d.id, d.notification_id, d.channel, d.status, d.attempts, d.attempted_at, d.accepted_at, d.lease_until,
                 d.refusal_code, d.detail, d.reference, d.created_at, d.updated_at
            FROM notify.deliveries d
            JOIN notify.notifications n ON n.id = d.notification_id
           WHERE n.user_id = ${query.userId}
             AND d.status IN ('accepted', 'refused', 'failed', 'abandoned')
           ORDER BY d.created_at DESC, d.id DESC
           LIMIT ${cap}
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

  async aggregate(): Promise<{ total: number; byStatus: Record<DeliveryStatus, number>; byChannel: Record<string, number> }> {
    const byStatus: Record<DeliveryStatus, number> = { pending: 0, accepted: 0, refused: 0, failed: 0, abandoned: 0 };
    const statusRows = await this.sql<Array<{ status: DeliveryStatus; n: string }>>`
      SELECT status, count(*)::text AS n FROM notify.deliveries GROUP BY status
    `;
    for (const row of statusRows) byStatus[row.status] = Number(row.n);
    const channelRows = await this.sql<Array<{ channel: string; n: string }>>`
      SELECT channel, count(*)::text AS n FROM notify.deliveries GROUP BY channel
    `;
    const byChannel: Record<string, number> = {};
    let total = 0;
    for (const row of channelRows) {
      const n = Number(row.n);
      byChannel[row.channel] = n;
      total += n;
    }
    return { total, byStatus, byChannel };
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
  };
}

export class PostgresTargetStore implements TargetStore {
  constructor(private readonly sql: Sql) {}

  async upsert(input: UpsertTargetInput): Promise<ChannelTarget> {
    const rows = await this.sql<TargetPgRow[]>`
      INSERT INTO notify.channel_targets (user_id, channel, address, locale, verify_token_hash, verify_expires_at)
      VALUES (${input.userId}, ${input.channel}, ${input.address}, ${input.locale}, ${input.verifyTokenHash}, ${input.verifyExpiresAt})
      ON CONFLICT (user_id, channel) DO UPDATE
        SET address = EXCLUDED.address,
            locale = EXCLUDED.locale,
            verify_token_hash = EXCLUDED.verify_token_hash,
            verify_expires_at = EXCLUDED.verify_expires_at,
            verified_at = CASE
              WHEN notify.channel_targets.address = EXCLUDED.address THEN notify.channel_targets.verified_at
              ELSE NULL
            END,
            updated_at = now()
      RETURNING user_id, channel, address, locale, verified_at, created_at, updated_at
    `;
    return fromTargetPg(rows[0]!);
  }

  async list(userId: string): Promise<ChannelTarget[]> {
    const rows = await this.sql<TargetPgRow[]>`
      SELECT user_id, channel, address, locale, verified_at, created_at, updated_at FROM notify.channel_targets
       WHERE user_id = ${userId}
       ORDER BY channel ASC
    `;
    return rows.map(fromTargetPg);
  }

  async verified(userId: string): Promise<ChannelTarget[]> {
    const rows = await this.sql<TargetPgRow[]>`
      SELECT user_id, channel, address, locale, verified_at, created_at, updated_at FROM notify.channel_targets
       WHERE user_id = ${userId} AND verified_at IS NOT NULL
       ORDER BY channel ASC
    `;
    return rows.map(fromTargetPg);
  }

  async unverifiedChannels(userId: string): Promise<readonly ChannelId[]> {
    const rows = await this.sql<{ channel: ChannelId }[]>`
      SELECT channel FROM notify.channel_targets
       WHERE user_id = ${userId} AND verified_at IS NULL
       ORDER BY channel ASC
    `;
    return rows.map((r) => r.channel);
  }

  async markVerified(userId: string, channel: ChannelId, tokenHash: string, now: Date): Promise<boolean> {
    const rows = await this.sql<Array<{ user_id: string }>>`
      UPDATE notify.channel_targets
         SET verified_at = ${now}, verify_token_hash = NULL, verify_expires_at = NULL, updated_at = now()
       WHERE user_id = ${userId}
         AND channel = ${channel}
         AND verify_token_hash = ${tokenHash}
         AND verify_expires_at > ${now}
      RETURNING user_id
    `;
    return rows.length > 0;
  }

  async remove(userId: string, channel: ChannelId): Promise<boolean> {
    const rows = await this.sql<Array<{ user_id: string }>>`
      DELETE FROM notify.channel_targets
       WHERE user_id = ${userId} AND channel = ${channel}
      RETURNING user_id
    `;
    return rows.length > 0;
  }
}
