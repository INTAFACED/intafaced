import type { Queryable } from '@intafaced/db';
import { waitSchema, type AlertWait, type WaitAnswer } from '@intafaced/contracts/alert-wait';
import { randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import { z } from 'zod';
import { isValidPositivePrice } from './decimal.js';
import {
  ALERT_CONDITIONS,
  ALERT_OUT_CHANNELS,
  EXTRA_CONDITIONS,
  conditionOfDirection,
  directionOfCondition,
  isAlertPriceSource,
  isSourcedAlertKind,
  type AlertCondition,
  type AlertPriceSource,
  type AlertEditState,
  type AlertMarketKind,
  marketKindOf,
  type AlertDirection,
  type AlertSide,
  type CreatePriceAlertInput,
  type PriceAlert,
  type SourcedAlertKind,
} from './types.js';

export class AlertValidationError extends Error {
  readonly code:
    | 'alert.invalid_price'
    | 'alert.invalid_market'
    | 'alert.venue_market_unlisted'
    | 'alert.invalid_direction'
    | 'alert.invalid_source'
    | 'alert.kind_unpublished'
    | 'alert.channel_invalid';
  constructor(code: AlertValidationError['code'], message: string) {
    super(message);
    this.name = 'AlertValidationError';
    this.code = code;
  }
}

export class AlertQuotaReachedError extends Error {
  constructor(
    readonly limit: number,
    readonly held?: number,
    readonly wanted?: number,
  ) {
    super(`alert.quota_reached: ${limit}`);
    this.name = 'AlertQuotaReachedError';
  }
}

const ALERT_UNWATCHED_AFTER_MS = 60_000;

const CHECKS_CLEARED = { checkedAt: null, unwatched: null } as const;

const isOpenAlert = (row: PriceAlert): boolean => row.status === 'active' || row.status === 'stopped';

export type BurstRule = { readonly windowMs: number; readonly max: number };

function nextBurst(
  state: { readonly burstStartedAt: Date | null; readonly burstCount: number },
  at: Date,
  rule: BurstRule,
): { readonly burstStartedAt: Date; readonly burstCount: number; readonly stop: boolean } {
  const open = state.burstStartedAt !== null && at.getTime() - state.burstStartedAt.getTime() <= rule.windowMs;
  const burstCount = open ? state.burstCount + 1 : 1;
  return { burstStartedAt: open ? state.burstStartedAt! : at, burstCount, stop: burstCount > rule.max };
}

type AlertRef = { readonly userId: string; readonly id: string };
type RearmTerms = { readonly at: Date; readonly maxOpen?: number };

export type WaitEnd =
  /** `owed`: the question is asked, and a delivery outside the app still has to be tried again. */
  | { readonly status: 'fired'; readonly fired: NonNullable<AlertWait['fired']>; readonly at: Date; readonly owed: boolean }
  | { readonly status: 'expired'; readonly unread: NonNullable<AlertWait['unread']> | null }
  /** We trade on another exchange now. This ends one that happened too, as long as nobody answered it. */
  | { readonly status: 'moved'; readonly at: Date };

/** A question nobody answered is asked for a day. */
const ASKED_FOR_MS = 86_400_000;

/** A waiting order still being watched is not over at its end time: the sweep first judges what happened until then. */
const stillJudged = (row: PriceAlert): boolean => Boolean(row.wait) && row.status === 'active';

/** What the person did with the question, and the try that says so. */
export interface WaitSaid {
  readonly answer: WaitAnswer;
  readonly by: string | null;
}

export interface AlertStore {
  create(input: CreatePriceAlertInput): Promise<PriceAlert>;
  createMany(inputs: readonly CreatePriceAlertInput[], maxOpen: number): Promise<readonly PriceAlert[]>;
  countOpen(userId: string, kind: SourcedAlertKind): Promise<number>;
  list(userId: string, limit?: number): Promise<readonly PriceAlert[]>;
  get(userId: string, id: string): Promise<PriceAlert | null>;
  listActiveByMarket(marketId: string, marketKind?: AlertMarketKind): Promise<readonly PriceAlert[]>;
  activeMarkets(marketKind?: AlertMarketKind): Promise<readonly string[]>;
  markFired(userId: string, id: string, at: Date): Promise<PriceAlert | null>;
  cancel(userId: string, id: string): Promise<PriceAlert | null>;
  replace(userId: string, id: string, next: AlertEditState, at: Date): Promise<PriceAlert | null>;
  setStopped(userId: string, id: string, stopped: boolean, at: Date): Promise<PriceAlert | null>;
  remove(userId: string, id: string): Promise<boolean>;
  expireDue(at: Date): Promise<number>;
  rearm(alert: AlertRef, next: AlertEditState, terms: RearmTerms): Promise<PriceAlert | null>;
  markChecked(ids: readonly string[], at: Date): Promise<void>;
  /** A waiting order is judged up to this moment: nothing before it is looked at again. */
  judgedTo(id: string, at: Date): Promise<void>;
  /** A waiting order is over: it happened, or its time ran out. */
  settleWait(id: string, end: WaitEnd): Promise<PriceAlert | null>;
  /** Every waiting order that still waits, was stopped, or happened in the last day and has no answer. */
  openWaits(at: Date): Promise<readonly (PriceAlert & { readonly wait: AlertWait })[]>;
  /** Whether this changed anything, and the order as it is after it. Null: there is none. */
  answerWait(userId: string, id: string, said: WaitSaid): Promise<{ row: PriceAlert; changed: boolean } | null>;
  /** Gives back what this same `by` took. */
  giveBackWait(userId: string, id: string, by: string): Promise<PriceAlert | null>;
  setLastSide(userId: string, id: string, side: AlertSide): Promise<void>;
  recordRepeat(
    userId: string,
    id: string,
    fireCount: number,
    at: Date,
    side: AlertSide | null,
    burst?: BurstRule,
  ): Promise<PriceAlert | null>;
}

function sourcedKind(input: CreatePriceAlertInput): SourcedAlertKind {
  const kind = input.kind ?? 'price';
  if (!isSourcedAlertKind(kind)) {
    throw new AlertValidationError('alert.kind_unpublished', `kind=${String(kind)}`);
  }
  return kind;
}

function conditionOf(input: CreatePriceAlertInput): AlertCondition {
  const condition = input.condition ?? conditionOfDirection(input.direction);
  if (!(ALERT_CONDITIONS as readonly string[]).includes(condition)) {
    throw new AlertValidationError('alert.invalid_direction', `condition=${String(condition)}`);
  }
  return condition;
}

function directionOf(input: CreatePriceAlertInput): AlertDirection {
  return input.condition ? directionOfCondition(input.condition) : input.direction;
}

export function assertAlertPriceSource(source: unknown, kind: string): AlertPriceSource {
  if (!isAlertPriceSource(source)) throw new AlertValidationError('alert.invalid_source', `source=${String(source)}`);
  if (source !== 'mark' && kind !== 'price') throw new AlertValidationError('alert.invalid_source', `source=${source} kind=${kind}`);
  return source;
}

function assertCreate(input: CreatePriceAlertInput): { kind: SourcedAlertKind; source: AlertPriceSource; marketKind: AlertMarketKind } {
  if (!input.marketId.trim()) {
    throw new AlertValidationError('alert.invalid_market', 'marketId required');
  }
  if (input.direction !== 'above' && input.direction !== 'below') {
    throw new AlertValidationError('alert.invalid_direction', `direction=${input.direction}`);
  }
  if (!isValidPositivePrice(input.targetPrice)) {
    throw new AlertValidationError('alert.invalid_price', `targetPrice=${input.targetPrice}`);
  }
  const kind = sourcedKind(input);
  const marketKind = input.marketKind ?? 'ours';
  if (marketKind !== 'ours' && marketKind !== 'venue')
    throw new AlertValidationError('alert.invalid_market', `marketKind=${String(marketKind)}`);
  if (marketKind === 'venue' && kind !== 'price') throw new AlertValidationError('alert.invalid_market', `kind=${kind} on a venue market`);
  return { kind, source: assertAlertPriceSource(input.source ?? 'mark', kind), marketKind };
}

export class MemoryAlertStore implements AlertStore {
  private readonly byId = new Map<string, PriceAlert>();

  async create(input: CreatePriceAlertInput): Promise<PriceAlert> {
    const { kind, source, marketKind } = assertCreate(input);
    if (input.maxOpen !== undefined && this.openCount(input.userId, kind) >= input.maxOpen) {
      throw new AlertQuotaReachedError(input.maxOpen);
    }
    const createdAt = new Date();
    const row: PriceAlert = {
      id: randomUUID(),
      userId: input.userId,
      marketId: input.marketId.trim(),
      kind,
      direction: directionOf(input),
      targetPrice: input.targetPrice.trim(),
      status: 'active',
      firedAt: null,
      createdAt,
      condition: conditionOf(input),
      name: input.name ?? null,
      message: input.message ?? null,
      expiresAt: input.expiresAt ?? null,
      lastSide: null,
      extras: input.extras ?? [],
      updatedAt: createdAt,
      frequency: input.frequency ?? 'once',
      fireCount: 0,
      lastFiredAt: null,
      stopReason: null,
      burstStartedAt: null,
      burstCount: 0,
      source,
      channels: input.channels ? [...input.channels] : null,
      webhookUrl: input.webhookUrl ?? null,
      marketKind,
      wait: input.wait ?? null,
    };
    this.byId.set(row.id, row);
    return row;
  }

  async createMany(inputs: readonly CreatePriceAlertInput[], maxOpen: number): Promise<readonly PriceAlert[]> {
    const first = inputs[0];
    if (!first) return [];
    const held = this.openCount(first.userId, 'price');
    if (held + inputs.length > maxOpen) throw new AlertQuotaReachedError(maxOpen, held, inputs.length);
    for (const input of inputs) assertCreate(input);
    return Promise.all(inputs.map((input) => this.create({ ...input })));
  }

  private openCount(userId: string, kind: SourcedAlertKind): number {
    return [...this.byId.values()].filter(
      (r) => r.userId === userId && r.kind === kind && (r.status === 'active' || r.status === 'stopped'),
    ).length;
  }

  async countOpen(userId: string, kind: SourcedAlertKind): Promise<number> {
    return this.openCount(userId, kind);
  }

  async list(userId: string, limit?: number): Promise<readonly PriceAlert[]> {
    const newestFirst = (a: PriceAlert, b: PriceAlert) => b.createdAt.getTime() - a.createdAt.getTime();
    const rows = [...this.byId.values()].filter((r) => r.userId === userId).sort(newestFirst);
    if (limit == null) return rows;
    const open = rows.filter(isOpenAlert);
    return [...open, ...rows.filter((r) => !isOpenAlert(r))].slice(0, limit).sort(newestFirst);
  }

  async get(userId: string, id: string): Promise<PriceAlert | null> {
    const row = this.byId.get(id);
    return row && row.userId === userId ? row : null;
  }

  async listActiveByMarket(marketId: string, marketKind: AlertMarketKind = 'ours'): Promise<readonly PriceAlert[]> {
    return [...this.byId.values()].filter((r) => r.marketId === marketId && marketKindOf(r) === marketKind && r.status === 'active');
  }

  async activeMarkets(marketKind: AlertMarketKind = 'ours'): Promise<readonly string[]> {
    return [
      ...new Set([...this.byId.values()].filter((r) => r.status === 'active' && marketKindOf(r) === marketKind).map((r) => r.marketId)),
    ].sort();
  }

  async markFired(userId: string, id: string, at: Date): Promise<PriceAlert | null> {
    const row = await this.get(userId, id);
    if (!row || row.status !== 'active') return null;
    const next: PriceAlert = { ...row, status: 'fired', firedAt: at, fireCount: row.fireCount + 1, lastFiredAt: at };
    this.byId.set(id, next);
    return next;
  }

  async cancel(userId: string, id: string): Promise<PriceAlert | null> {
    const row = await this.get(userId, id);
    if (!row || row.status === 'cancelled') return row;
    if (row.status === 'fired' || row.status === 'expired') return row;
    const next: PriceAlert = { ...row, status: 'cancelled', updatedAt: new Date() };
    this.byId.set(id, next);
    return next;
  }

  async replace(userId: string, id: string, next: AlertEditState, at: Date): Promise<PriceAlert | null> {
    const row = await this.get(userId, id);
    if (!row || (row.status !== 'active' && row.status !== 'stopped')) return null;
    const updated: PriceAlert = { ...row, ...next, ...CHECKS_CLEARED, lastSide: null, updatedAt: at };
    this.byId.set(id, updated);
    return updated;
  }

  async setStopped(userId: string, id: string, stopped: boolean, at: Date): Promise<PriceAlert | null> {
    const row = await this.get(userId, id);
    if (!row) return null;
    if (stopped && row.status !== 'active') return row;
    if (!stopped && row.status !== 'stopped') return row;
    const updated: PriceAlert = {
      ...row,
      ...CHECKS_CLEARED,
      status: stopped ? 'stopped' : 'active',
      lastSide: null,
      stopReason: null,
      burstStartedAt: null,
      burstCount: 0,
      updatedAt: at,
    };
    this.byId.set(id, updated);
    return updated;
  }

  async remove(userId: string, id: string): Promise<boolean> {
    const row = await this.get(userId, id);
    return row ? this.byId.delete(id) : false;
  }

  async expireDue(at: Date): Promise<number> {
    let expired = 0;
    for (const row of this.byId.values()) {
      if (isOpenAlert(row) && !stillJudged(row) && row.expiresAt !== null && row.expiresAt.getTime() <= at.getTime()) {
        this.byId.set(row.id, { ...row, status: 'expired' });
        expired += 1;
      }
    }
    return expired;
  }

  async rearm({ userId, id }: AlertRef, next: AlertEditState, { at, maxOpen }: RearmTerms): Promise<PriceAlert | null> {
    const row = await this.get(userId, id);
    if (!row || (row.status !== 'fired' && row.status !== 'expired')) return null;
    if (maxOpen !== undefined && this.openCount(userId, row.kind) >= maxOpen) throw new AlertQuotaReachedError(maxOpen);
    const updated: PriceAlert = {
      ...row,
      ...next,
      ...CHECKS_CLEARED,
      status: 'active',
      firedAt: null,
      fireCount: row.firedAt === null ? row.fireCount : Math.max(1, row.fireCount),
      lastFiredAt: row.lastFiredAt ?? row.firedAt,
      lastSide: null,
      stopReason: null,
      burstStartedAt: null,
      burstCount: 0,
      updatedAt: at,
    };
    this.byId.set(id, updated);
    return updated;
  }

  async markChecked(ids: readonly string[], at: Date): Promise<void> {
    for (const id of ids) {
      const row = this.byId.get(id);
      const from = row?.checkedAt ?? null;
      if (!row || (from && from >= at)) continue;
      const missed = from && at.getTime() - from.getTime() > ALERT_UNWATCHED_AFTER_MS ? { unwatched: { from, to: at } } : {};
      this.byId.set(id, { ...row, checkedAt: at, ...missed });
    }
  }

  async judgedTo(id: string, at: Date): Promise<void> {
    const row = this.byId.get(id);
    if (row && stillJudged(row) && !(row.checkedAt && row.checkedAt >= at)) this.byId.set(id, { ...row, checkedAt: at });
  }

  async settleWait(id: string, end: WaitEnd): Promise<PriceAlert | null> {
    const row = this.byId.get(id);
    if (row?.wait && end.status === 'moved') {
      if (row.wait.answer || row.wait.moved) return null;
      const ended: PriceAlert = { ...row, status: 'expired', wait: { ...row.wait, moved: end.at.toISOString() } };
      this.byId.set(id, ended);
      return ended;
    }
    if (!row?.wait || row.status !== 'active' || end.status === 'moved') return null;
    const next: PriceAlert =
      end.status === 'fired'
        ? {
            ...row,
            ...(end.owed ? {} : { status: 'fired', fireCount: row.fireCount + 1 }),
            firedAt: row.firedAt ?? end.at,
            lastFiredAt: row.firedAt ?? end.at,
            wait: { ...row.wait, fired: end.fired },
          }
        : { ...row, status: 'expired', wait: { ...row.wait, unread: end.unread } };
    this.byId.set(id, next);
    return next;
  }

  async openWaits(at: Date) {
    const since = at.getTime() - ASKED_FOR_MS;
    return [...this.byId.values()].flatMap((row) => {
      const { wait, status, firedAt } = row;
      const open = status === 'active' || status === 'stopped' || (status === 'fired' && firedAt !== null && firedAt.getTime() > since);
      return wait && !wait.answer && !wait.moved && open ? [{ ...row, wait }] : [];
    });
  }

  async answerWait(userId: string, id: string, { answer, by }: WaitSaid) {
    const row = await this.get(userId, id);
    if (!row?.wait) return null;
    if (!row.wait.fired || row.wait.answer || row.wait.moved) return { row, changed: false };
    const next: PriceAlert = { ...row, wait: { ...row.wait, answer, by } };
    this.byId.set(id, next);
    return { row: next, changed: true };
  }

  async giveBackWait(userId: string, id: string, by: string): Promise<PriceAlert | null> {
    const row = await this.get(userId, id);
    if (!row?.wait) return null;
    if (row.wait.answer !== 'opened' || row.wait.by !== by) return row;
    const { answer: _answer, by: _by, ...wait } = row.wait;
    const next: PriceAlert = { ...row, wait };
    this.byId.set(id, next);
    return next;
  }

  async setLastSide(userId: string, id: string, side: AlertSide): Promise<void> {
    const row = await this.get(userId, id);
    if (row && row.status === 'active') this.byId.set(id, { ...row, lastSide: side });
  }

  async recordRepeat(
    userId: string,
    id: string,
    fireCount: number,
    at: Date,
    side: AlertSide | null,
    burst?: BurstRule,
  ): Promise<PriceAlert | null> {
    const row = await this.get(userId, id);
    if (!row || row.status !== 'active' || row.fireCount !== fireCount) return null;
    const counted = burst ? nextBurst(row, at, burst) : null;
    const next: PriceAlert = {
      ...row,
      fireCount: fireCount + 1,
      lastFiredAt: at,
      lastSide: side ?? row.lastSide,
      ...(counted
        ? {
            burstStartedAt: counted.burstStartedAt,
            burstCount: counted.burstCount,
            ...(counted.stop ? { status: 'stopped' as const, stopReason: 'burst' as const, updatedAt: at } : {}),
          }
        : {}),
    };
    this.byId.set(id, next);
    return next;
  }
}

const KindRow = z.object({ kind: z.string() });
const CountRow = z.object({ n: z.number().int() });
const AlertRow = z.object({
  id: z.string(),
  user_id: z.string(),
  market_id: z.string(),
  kind: z.string(),
  direction: z.enum(['above', 'below']),
  target_price: z.string(),
  status: z.enum(['active', 'fired', 'cancelled', 'expired', 'stopped']),
  fired_at: z.date().nullable(),
  created_at: z.date(),
  condition: z.enum(ALERT_CONDITIONS),
  name: z.string().nullable(),
  message: z.string().nullable(),
  expires_at: z.date().nullable(),
  last_side: z.enum(['below', 'at_or_above']).nullable(),
  extra_conditions: z.array(z.object({ condition: z.enum(EXTRA_CONDITIONS), targetPrice: z.string() })).nullable(),
  updated_at: z.date(),
  frequency: z.string(),
  fire_count: z.number().int(),
  last_fired_at: z.date().nullable(),
  stop_reason: z.string().nullable(),
  burst_started_at: z.date().nullable(),
  burst_count: z.number().int(),
  source: z.string(),
  channels: z.array(z.string()).nullable(),
  webhook_url: z.string().nullable(),
  market_kind: z.string(),
  checked_at: z.date().nullable(),
  unwatched_from: z.date().nullable(),
  unwatched_to: z.date().nullable(),
  wait: waitSchema.nullable(),
});
type AlertRow = z.infer<typeof AlertRow>;

const EMPTY_POLL_CACHE_MS = 15_000;
let alertsWriteEpoch = 0;

function bumpAlertsWriteEpoch(): void {
  alertsWriteEpoch += 1;
}

export class PostgresAlertStore implements AlertStore {
  private readonly activeMarketsEmpty = new Map<AlertMarketKind, { until: number; epoch: number }>();
  private openWaitsEmpty: { until: number; atMs: number; epoch: number } | null = null;
  private expireDueEmpty: { until: number; nextExpiresAtMs: number | null; epoch: number } | null = null;

  constructor(private readonly sql: Sql) {}

  private invalidateCaches(): void {
    bumpAlertsWriteEpoch();
    this.activeMarketsEmpty.clear();
    this.openWaitsEmpty = null;
    this.expireDueEmpty = null;
  }

  async create(input: CreatePriceAlertInput): Promise<PriceAlert> {
    const { kind, source, marketKind } = assertCreate(input);
    const id = randomUUID();
    const insert = (sql: Queryable) => sql<AlertRow[]>`
      INSERT INTO notify.price_alerts (id, user_id, market_id, kind, direction, target_price, status, condition, name, message, expires_at, extra_conditions, frequency, source, channels, webhook_url, market_kind, wait)
      VALUES (${id}, ${input.userId}, ${input.marketId.trim()}, ${kind}, ${directionOf(input)}, ${input.targetPrice.trim()}, 'active',
        ${conditionOf(input)}, ${input.name ?? null}, ${input.message ?? null}, ${input.expiresAt ?? null}, ${sql.json((input.extras ?? []) as never)},
        ${input.frequency ?? 'once'}, ${source}, ${input.channels ? sql.json([...input.channels] as never) : null}, ${input.webhookUrl ?? null}, ${marketKind},
        ${input.wait ? sql.json(input.wait) : null})
      RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
    `;
    if (input.maxOpen === undefined) {
      const row = mapRow((await insert(this.sql))[0]!);
      this.invalidateCaches();
      return row;
    }
    const maxOpen = input.maxOpen;
    const row = await this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`notify.alert_quota:${input.userId}`}, 0))`;
      const [counted] = await tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM notify.price_alerts
        WHERE user_id = ${input.userId} AND kind = ${kind} AND status IN ('active', 'stopped')
      `;
      if ((counted?.n ?? 0) >= maxOpen) throw new AlertQuotaReachedError(maxOpen);
      return mapRow((await insert(tx))[0]!);
    });
    this.invalidateCaches();
    return row;
  }

  async createMany(inputs: readonly CreatePriceAlertInput[], maxOpen: number): Promise<readonly PriceAlert[]> {
    if (inputs.length === 0) return [];
    const rows = await this.sql.begin((tx) => insertPriceAlerts(tx, inputs, maxOpen));
    this.invalidateCaches();
    return rows;
  }

  async countOpen(userId: string, kind: SourcedAlertKind): Promise<number> {
    const [counted] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notify.price_alerts
      WHERE user_id = ${userId} AND kind = ${kind} AND status IN ('active', 'stopped')
    `;
    return counted?.n ?? 0;
  }

  async list(userId: string, limit?: number): Promise<readonly PriceAlert[]> {
    const rows =
      limit == null
        ? await this.sql<AlertRow[]>`
            SELECT id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
            FROM notify.price_alerts
            WHERE user_id = ${userId}
            ORDER BY created_at DESC
          `
        : await this.sql<AlertRow[]>`
            SELECT id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
            FROM (
              SELECT id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
              FROM notify.price_alerts
              WHERE user_id = ${userId}
              ORDER BY (status IN ('active', 'stopped')) DESC, created_at DESC
              LIMIT ${limit}
            ) AS kept
            ORDER BY created_at DESC
          `;
    return rows.map(mapRow);
  }

  async get(userId: string, id: string): Promise<PriceAlert | null> {
    const rows = await this.sql<AlertRow[]>`
      SELECT id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
      FROM notify.price_alerts
      WHERE user_id = ${userId} AND id = ${id}
      LIMIT 1
    `;
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async listActiveByMarket(marketId: string, marketKind: AlertMarketKind = 'ours'): Promise<readonly PriceAlert[]> {
    const rows = await this.sql<AlertRow[]>`
      SELECT id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
      FROM notify.price_alerts
      WHERE market_id = ${marketId} AND market_kind = ${marketKind} AND status = 'active'
    `;
    return rows.map(mapRow);
  }

  async activeMarkets(marketKind: AlertMarketKind = 'ours'): Promise<readonly string[]> {
    const cached = this.activeMarketsEmpty.get(marketKind);
    if (cached && cached.epoch === alertsWriteEpoch && Date.now() < cached.until) return [];
    const startEpoch = alertsWriteEpoch;
    const rows = await this.sql<{ market_id: string }[]>`
      SELECT DISTINCT market_id
      FROM notify.price_alerts
      WHERE status = 'active' AND market_kind = ${marketKind}
      ORDER BY market_id
    `;
    if (rows.length === 0 && startEpoch === alertsWriteEpoch) {
      this.activeMarketsEmpty.set(marketKind, { until: Date.now() + EMPTY_POLL_CACHE_MS, epoch: startEpoch });
    } else if (rows.length > 0) {
      this.activeMarketsEmpty.delete(marketKind);
    }
    return rows.map((r) => r.market_id);
  }

  async markFired(userId: string, id: string, at: Date): Promise<PriceAlert | null> {
    const rows = await this.sql<AlertRow[]>`
      UPDATE notify.price_alerts
      SET status = 'fired', fired_at = ${at}, fire_count = fire_count + 1, last_fired_at = ${at}
      WHERE user_id = ${userId} AND id = ${id} AND status = 'active'
      RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
    `;
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async cancel(userId: string, id: string): Promise<PriceAlert | null> {
    const rows = await this.sql<AlertRow[]>`
      UPDATE notify.price_alerts
      SET status = 'cancelled', updated_at = now()
      WHERE user_id = ${userId} AND id = ${id} AND status IN ('active', 'stopped')
      RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
    `;
    if (rows[0]) return mapRow(rows[0]);
    return this.get(userId, id);
  }

  async replace(userId: string, id: string, next: AlertEditState, at: Date): Promise<PriceAlert | null> {
    const rows = await this.sql<AlertRow[]>`
      UPDATE notify.price_alerts
      SET direction = ${next.direction}, target_price = ${next.targetPrice}, condition = ${next.condition}, name = ${next.name},
          message = ${next.message}, expires_at = ${next.expiresAt}, extra_conditions = ${this.sql.json(next.extras as never)},
          frequency = ${next.frequency}, source = ${next.source}, last_side = NULL, updated_at = ${at},
          checked_at = NULL, unwatched_from = NULL, unwatched_to = NULL
      WHERE user_id = ${userId} AND id = ${id} AND status IN ('active', 'stopped')
      RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
    `;
    if (rows[0]) {
      this.invalidateCaches();
      return mapRow(rows[0]);
    }
    return null;
  }

  async setStopped(userId: string, id: string, stopped: boolean, at: Date): Promise<PriceAlert | null> {
    const from = stopped ? 'active' : 'stopped';
    const to = stopped ? 'stopped' : 'active';
    const rows = await this.sql<AlertRow[]>`
      UPDATE notify.price_alerts
      SET status = ${to}, last_side = NULL, stop_reason = NULL, burst_started_at = NULL, burst_count = 0, updated_at = ${at},
          checked_at = NULL, unwatched_from = NULL, unwatched_to = NULL
      WHERE user_id = ${userId} AND id = ${id} AND status = ${from}
      RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
    `;
    if (rows[0]) {
      this.invalidateCaches();
      return mapRow(rows[0]);
    }
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<boolean> {
    const rows = await this.sql<{ id: string }[]>`DELETE FROM notify.price_alerts WHERE user_id = ${userId} AND id = ${id} RETURNING id`;
    if (rows.length > 0) this.invalidateCaches();
    return rows.length > 0;
  }

  async expireDue(at: Date): Promise<number> {
    const atMs = at.getTime();
    if (
      this.expireDueEmpty &&
      this.expireDueEmpty.epoch === alertsWriteEpoch &&
      Date.now() < this.expireDueEmpty.until &&
      (this.expireDueEmpty.nextExpiresAtMs === null || atMs < this.expireDueEmpty.nextExpiresAtMs)
    ) {
      return 0;
    }
    const startEpoch = alertsWriteEpoch;
    const [row] = await this.sql<{ expired: number; next_expires_at: Date | null }[]>`
      WITH expired AS (
        UPDATE notify.price_alerts
        SET status = 'expired'
        WHERE status IN ('active', 'stopped') AND expires_at IS NOT NULL AND expires_at <= ${at}
          AND (wait IS NULL OR status = 'stopped')
        RETURNING id
      )
      SELECT count(*)::int AS expired,
             (SELECT min(expires_at) FROM notify.price_alerts
               WHERE status IN ('active', 'stopped') AND expires_at IS NOT NULL AND expires_at > ${at}
                 AND (wait IS NULL OR status = 'stopped')) AS next_expires_at
      FROM expired
    `;
    const expired = row?.expired ?? 0;
    if (expired === 0 && startEpoch === alertsWriteEpoch) {
      this.expireDueEmpty = {
        until: Date.now() + EMPTY_POLL_CACHE_MS,
        nextExpiresAtMs: row?.next_expires_at ? new Date(row.next_expires_at).getTime() : null,
        epoch: startEpoch,
      };
    } else if (expired > 0) {
      this.invalidateCaches();
    }
    return expired;
  }

  async rearm({ userId, id }: AlertRef, next: AlertEditState, { at, maxOpen }: RearmTerms): Promise<PriceAlert | null> {
    const rearmed = await this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`notify.alert_quota:${userId}`}, 0))`;
      const [held] = KindRow.array().parse(
        await tx`SELECT kind FROM notify.price_alerts WHERE user_id = ${userId} AND id = ${id} AND status IN ('fired', 'expired') FOR UPDATE`,
      );
      if (!held) return null;
      if (maxOpen !== undefined) {
        const [counted] = CountRow.array().parse(
          await tx`
          SELECT count(*)::int AS n FROM notify.price_alerts
          WHERE user_id = ${userId} AND kind = ${held.kind} AND status IN ('active', 'stopped')
        `,
        );
        if ((counted?.n ?? 0) >= maxOpen) throw new AlertQuotaReachedError(maxOpen);
      }
      const [row] = AlertRow.array().parse(
        await tx`
        UPDATE notify.price_alerts
        SET status = 'active', direction = ${next.direction}, target_price = ${next.targetPrice}, condition = ${next.condition},
            name = ${next.name}, message = ${next.message}, expires_at = ${next.expiresAt},
            extra_conditions = ${tx.json(next.extras)}, frequency = ${next.frequency}, source = ${next.source},
            fire_count = CASE WHEN fired_at IS NULL THEN fire_count ELSE GREATEST(1, fire_count) END,
            last_fired_at = COALESCE(last_fired_at, fired_at), fired_at = NULL,
            last_side = NULL, stop_reason = NULL, burst_started_at = NULL, burst_count = 0, updated_at = ${at},
            checked_at = NULL, unwatched_from = NULL, unwatched_to = NULL
        WHERE user_id = ${userId} AND id = ${id}
        RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
      `,
      );
      return row ? mapRow(row) : null;
    });
    if (rearmed) this.invalidateCaches();
    return rearmed;
  }

  async markChecked(ids: readonly string[], at: Date): Promise<void> {
    if (ids.length === 0) return;
    const missedBefore = new Date(at.getTime() - ALERT_UNWATCHED_AFTER_MS);
    await this.sql`
      UPDATE notify.price_alerts
      SET unwatched_from = CASE WHEN checked_at < ${missedBefore} THEN checked_at ELSE unwatched_from END,
          unwatched_to = CASE WHEN checked_at < ${missedBefore} THEN ${at}::timestamptz ELSE unwatched_to END,
          checked_at = ${at}
      WHERE id IN ${this.sql([...ids])} AND (checked_at IS NULL OR checked_at < ${at})
    `;
  }

  async judgedTo(id: string, at: Date): Promise<void> {
    await this.sql`
      UPDATE notify.price_alerts
      SET checked_at = ${at}
      WHERE id = ${id} AND wait IS NOT NULL AND status = 'active' AND (checked_at IS NULL OR checked_at < ${at})
    `;
  }

  async openWaits(at: Date) {
    const atMs = at.getTime();
    if (
      this.openWaitsEmpty &&
      this.openWaitsEmpty.epoch === alertsWriteEpoch &&
      Date.now() < this.openWaitsEmpty.until &&
      atMs >= this.openWaitsEmpty.atMs
    ) {
      return [];
    }
    const startEpoch = alertsWriteEpoch;
    const { sql } = this;
    const rows = await sql<AlertRow[]>`
      SELECT id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
      FROM notify.price_alerts
      WHERE wait IS NOT NULL AND wait->>'answer' IS NULL AND wait->>'moved' IS NULL
        AND (status IN ('active', 'stopped') OR (status = 'fired' AND fired_at > ${new Date(at.getTime() - ASKED_FOR_MS)}))
    `;
    const mapped = rows.map(mapRow).flatMap((row) => (row.wait ? [{ ...row, wait: row.wait }] : []));
    if (mapped.length === 0 && startEpoch === alertsWriteEpoch) {
      this.openWaitsEmpty = { until: Date.now() + EMPTY_POLL_CACHE_MS, atMs, epoch: startEpoch };
    } else if (mapped.length > 0) {
      this.openWaitsEmpty = null;
    }
    return mapped;
  }

  async settleWait(id: string, end: WaitEnd): Promise<PriceAlert | null> {
    if (end.status === 'moved') {
      const { sql } = this;
      const [ended] = await sql<AlertRow[]>`
        UPDATE notify.price_alerts
        SET status = 'expired', wait = wait || ${sql.json({ moved: end.at.toISOString() })}
        WHERE id = ${id} AND wait IS NOT NULL AND wait->>'answer' IS NULL AND wait->>'moved' IS NULL
        RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
      `;
      if (ended) this.invalidateCaches();
      return ended ? mapRow(ended) : null;
    }
    const rows =
      end.status === 'fired'
        ? await this.sql<AlertRow[]>`
            UPDATE notify.price_alerts
            SET status = ${end.owed ? 'active' : 'fired'}, fire_count = fire_count + ${end.owed ? 0 : 1},
                fired_at = coalesce(fired_at, ${end.at}), last_fired_at = coalesce(fired_at, ${end.at}),
                wait = wait || ${this.sql.json({ fired: end.fired })}
            WHERE id = ${id} AND wait IS NOT NULL AND status = 'active'
            RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
          `
        : await this.sql<AlertRow[]>`
            UPDATE notify.price_alerts
            SET status = 'expired', wait = wait || ${this.sql.json({ unread: end.unread })}
            WHERE id = ${id} AND wait IS NOT NULL AND status = 'active'
            RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
          `;
    if (rows[0]) this.invalidateCaches();
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async answerWait(userId: string, id: string, { answer, by }: WaitSaid) {
    const rows = await this.sql<AlertRow[]>`
      UPDATE notify.price_alerts
      SET wait = wait || ${this.sql.json({ answer, by })}
      WHERE user_id = ${userId} AND id = ${id} AND wait->>'fired' IS NOT NULL AND wait->>'answer' IS NULL
        AND wait->>'moved' IS NULL
      RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
    `;
    if (rows[0]) {
      this.invalidateCaches();
      return { row: mapRow(rows[0]), changed: true };
    }
    const row = await this.get(userId, id);
    return row?.wait ? { row, changed: false } : null;
  }

  async giveBackWait(userId: string, id: string, by: string): Promise<PriceAlert | null> {
    await this.sql`
      UPDATE notify.price_alerts
      SET wait = wait - 'answer' - 'by'
      WHERE user_id = ${userId} AND id = ${id} AND wait->>'answer' = 'opened' AND wait->>'by' = ${by}
    `;
    this.invalidateCaches();
    const row = await this.get(userId, id);
    return row?.wait ? row : null;
  }

  async setLastSide(userId: string, id: string, side: AlertSide): Promise<void> {
    await this.sql`
      UPDATE notify.price_alerts
      SET last_side = ${side}
      WHERE user_id = ${userId} AND id = ${id} AND status = 'active'
    `;
  }

  async recordRepeat(
    userId: string,
    id: string,
    fireCount: number,
    at: Date,
    side: AlertSide | null,
    burst?: BurstRule,
  ): Promise<PriceAlert | null> {
    return this.sql.begin(async (tx) => {
      const [row] = await tx<AlertRow[]>`
        SELECT id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
        FROM notify.price_alerts
        WHERE user_id = ${userId} AND id = ${id} AND status = 'active' AND fire_count = ${fireCount}
        FOR UPDATE
      `;
      if (!row) return null;
      const counted = burst ? nextBurst({ burstStartedAt: row.burst_started_at, burstCount: row.burst_count }, at, burst) : null;
      const stop = counted?.stop === true;
      const [updated] = await tx<AlertRow[]>`
        UPDATE notify.price_alerts
        SET fire_count = fire_count + 1, last_fired_at = ${at}, last_side = COALESCE(${side}, last_side),
            burst_started_at = ${counted ? counted.burstStartedAt : row.burst_started_at},
            burst_count = ${counted ? counted.burstCount : row.burst_count},
            status = ${stop ? 'stopped' : 'active'}, stop_reason = ${stop ? 'burst' : null},
            updated_at = ${stop ? at : row.updated_at}
        WHERE user_id = ${userId} AND id = ${id}
        RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
      `;
      return updated ? mapRow(updated) : null;
    });
  }
}

function mapRow(r: AlertRow): PriceAlert {
  return {
    id: r.id,
    userId: r.user_id,
    marketId: r.market_id,
    kind: isSourcedAlertKind(r.kind) ? r.kind : 'price',
    direction: r.direction,
    targetPrice: r.target_price,
    status: r.status,
    firedAt: r.fired_at,
    createdAt: r.created_at,
    condition: r.condition,
    name: r.name,
    message: r.message,
    expiresAt: r.expires_at,
    lastSide: r.last_side,
    extras: r.extra_conditions ?? [],
    updatedAt: r.updated_at,
    frequency: r.frequency === 'every_crossing' ? 'every_crossing' : 'once',
    fireCount: r.fire_count,
    lastFiredAt: r.last_fired_at,
    stopReason: r.stop_reason === 'burst' ? 'burst' : null,
    burstStartedAt: r.burst_started_at,
    burstCount: r.burst_count,
    source: storedSource(r),
    channels: r.channels === null ? null : ALERT_OUT_CHANNELS.filter((c) => r.channels!.includes(c)),
    webhookUrl: r.webhook_url,
    marketKind: storedMarketKind(r),
    checkedAt: r.checked_at,
    unwatched: r.unwatched_from && r.unwatched_to ? { from: r.unwatched_from, to: r.unwatched_to } : null,
    wait: r.wait,
  };
}

function storedMarketKind(r: AlertRow): AlertMarketKind {
  if (r.market_kind === 'ours' || r.market_kind === 'venue') return r.market_kind;
  throw new Error(`notify.price_alerts ${r.id} has an unknown market kind ${String(r.market_kind)} — refuse rather than mark it`);
}

function storedSource(r: AlertRow): AlertPriceSource {
  if (isAlertPriceSource(r.source)) return r.source;
  throw new Error(`notify.price_alerts ${r.id} has an unknown source ${String(r.source)} — refuse rather than evaluate it on the mark`);
}

export async function insertPriceAlerts(
  tx: Queryable,
  inputs: readonly CreatePriceAlertInput[],
  maxOpen: number,
): Promise<readonly PriceAlert[]> {
  const first = inputs[0];
  if (!first) return [];
  const checked = inputs.map((input) => assertCreate(input));
  const sources = checked.map((c) => c.source);
  const marketKinds = checked.map((c) => c.marketKind);
  await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`notify.alert_quota:${first.userId}`}, 0))`;
  const [counted] = await tx<{ n: number }[]>`
    SELECT count(*)::int AS n FROM notify.price_alerts
    WHERE user_id = ${first.userId} AND kind = 'price' AND status IN ('active', 'stopped')
  `;
  const held = counted?.n ?? 0;
  if (held + inputs.length > maxOpen) throw new AlertQuotaReachedError(maxOpen, held, inputs.length);
  const rows: PriceAlert[] = [];
  for (const [i, input] of inputs.entries()) {
    const [row] = await tx<AlertRow[]>`
      INSERT INTO notify.price_alerts (id, user_id, market_id, kind, direction, target_price, status, condition, name, message, expires_at, extra_conditions, frequency, source, channels, webhook_url, market_kind)
      VALUES (${randomUUID()}, ${input.userId}, ${input.marketId.trim()}, 'price', ${directionOf(input)}, ${input.targetPrice.trim()}, 'active',
        ${conditionOf(input)}, ${input.name ?? null}, ${input.message ?? null}, ${input.expiresAt ?? null}, ${tx.json((input.extras ?? []) as never)},
        ${input.frequency ?? 'once'}, ${sources[i]!}, ${input.channels ? tx.json([...input.channels] as never) : null}, ${input.webhookUrl ?? null}, ${marketKinds[i] ?? 'ours'})
      RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind, checked_at, unwatched_from, unwatched_to, wait
    `;
    rows.push(mapRow(row!));
  }
  bumpAlertsWriteEpoch();
  return rows;
}
