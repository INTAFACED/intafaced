import type { Queryable } from '@intafaced/db';
import { randomUUID } from 'node:crypto';
import type { Sql } from 'postgres';
import { isValidPositivePrice } from './decimal.js';
import {
  ALERT_CONDITIONS,
  ALERT_OUT_CHANNELS,
  conditionOfDirection,
  directionOfCondition,
  isAlertPriceSource,
  isSourcedAlertKind,
  type AlertCondition,
  type AlertPriceSource,
  type AlertEditState,
  type AlertExtra,
  type AlertFrequency,
  type AlertMarketKind,
  marketKindOf,
  type AlertStopReason,
  type AlertDirection,
  type AlertSide,
  type AlertStatus,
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
    const rows = [...this.byId.values()].filter((r) => r.userId === userId).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    return limit == null ? rows : rows.slice(0, limit);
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
    const next: PriceAlert = { ...row, status: 'fired', firedAt: at };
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
    const updated: PriceAlert = { ...row, ...next, lastSide: null, updatedAt: at };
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
      if ((row.status === 'active' || row.status === 'stopped') && row.expiresAt !== null && row.expiresAt.getTime() <= at.getTime()) {
        this.byId.set(row.id, { ...row, status: 'expired' });
        expired += 1;
      }
    }
    return expired;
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

export class PostgresAlertStore implements AlertStore {
  constructor(private readonly sql: Sql) {}

  async create(input: CreatePriceAlertInput): Promise<PriceAlert> {
    const { kind, source, marketKind } = assertCreate(input);
    const id = randomUUID();
    const insert = (sql: Queryable) => sql<AlertRow[]>`
      INSERT INTO notify.price_alerts (id, user_id, market_id, kind, direction, target_price, status, condition, name, message, expires_at, extra_conditions, frequency, source, channels, webhook_url, market_kind)
      VALUES (${id}, ${input.userId}, ${input.marketId.trim()}, ${kind}, ${directionOf(input)}, ${input.targetPrice.trim()}, 'active',
        ${conditionOf(input)}, ${input.name ?? null}, ${input.message ?? null}, ${input.expiresAt ?? null}, ${sql.json((input.extras ?? []) as never)},
        ${input.frequency ?? 'once'}, ${source}, ${input.channels ? sql.json([...input.channels] as never) : null}, ${input.webhookUrl ?? null}, ${marketKind})
      RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind
    `;
    if (input.maxOpen === undefined) return mapRow((await insert(this.sql))[0]!);
    const maxOpen = input.maxOpen;
    return this.sql.begin(async (tx) => {
      await tx`SELECT pg_advisory_xact_lock(hashtextextended(${`notify.alert_quota:${input.userId}`}, 0))`;
      const [counted] = await tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM notify.price_alerts
        WHERE user_id = ${input.userId} AND kind = ${kind} AND status IN ('active', 'stopped')
      `;
      if ((counted?.n ?? 0) >= maxOpen) throw new AlertQuotaReachedError(maxOpen);
      return mapRow((await insert(tx))[0]!);
    });
  }

  async createMany(inputs: readonly CreatePriceAlertInput[], maxOpen: number): Promise<readonly PriceAlert[]> {
    if (inputs.length === 0) return [];
    return this.sql.begin((tx) => insertPriceAlerts(tx, inputs, maxOpen));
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
            SELECT id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind
            FROM notify.price_alerts
            WHERE user_id = ${userId}
            ORDER BY created_at DESC
          `
        : await this.sql<AlertRow[]>`
            SELECT id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind
            FROM notify.price_alerts
            WHERE user_id = ${userId}
            ORDER BY created_at DESC
            LIMIT ${limit}
          `;
    return rows.map(mapRow);
  }

  async get(userId: string, id: string): Promise<PriceAlert | null> {
    const rows = await this.sql<AlertRow[]>`
      SELECT id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind
      FROM notify.price_alerts
      WHERE user_id = ${userId} AND id = ${id}
      LIMIT 1
    `;
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async listActiveByMarket(marketId: string, marketKind: AlertMarketKind = 'ours'): Promise<readonly PriceAlert[]> {
    const rows = await this.sql<AlertRow[]>`
      SELECT id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind
      FROM notify.price_alerts
      WHERE market_id = ${marketId} AND market_kind = ${marketKind} AND status = 'active'
    `;
    return rows.map(mapRow);
  }

  async activeMarkets(marketKind: AlertMarketKind = 'ours'): Promise<readonly string[]> {
    const rows = await this.sql<{ market_id: string }[]>`
      SELECT DISTINCT market_id
      FROM notify.price_alerts
      WHERE status = 'active' AND market_kind = ${marketKind}
      ORDER BY market_id
    `;
    return rows.map((r) => r.market_id);
  }

  async markFired(userId: string, id: string, at: Date): Promise<PriceAlert | null> {
    const rows = await this.sql<AlertRow[]>`
      UPDATE notify.price_alerts
      SET status = 'fired', fired_at = ${at}
      WHERE user_id = ${userId} AND id = ${id} AND status = 'active'
      RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind
    `;
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async cancel(userId: string, id: string): Promise<PriceAlert | null> {
    const rows = await this.sql<AlertRow[]>`
      UPDATE notify.price_alerts
      SET status = 'cancelled', updated_at = now()
      WHERE user_id = ${userId} AND id = ${id} AND status IN ('active', 'stopped')
      RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind
    `;
    if (rows[0]) return mapRow(rows[0]);
    return this.get(userId, id);
  }

  async replace(userId: string, id: string, next: AlertEditState, at: Date): Promise<PriceAlert | null> {
    const rows = await this.sql<AlertRow[]>`
      UPDATE notify.price_alerts
      SET direction = ${next.direction}, target_price = ${next.targetPrice}, condition = ${next.condition}, name = ${next.name},
          message = ${next.message}, expires_at = ${next.expiresAt}, extra_conditions = ${this.sql.json(next.extras as never)},
          frequency = ${next.frequency}, source = ${next.source}, last_side = NULL, updated_at = ${at}
      WHERE user_id = ${userId} AND id = ${id} AND status IN ('active', 'stopped')
      RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind
    `;
    return rows[0] ? mapRow(rows[0]) : null;
  }

  async setStopped(userId: string, id: string, stopped: boolean, at: Date): Promise<PriceAlert | null> {
    const from = stopped ? 'active' : 'stopped';
    const to = stopped ? 'stopped' : 'active';
    const rows = await this.sql<AlertRow[]>`
      UPDATE notify.price_alerts
      SET status = ${to}, last_side = NULL, stop_reason = NULL, burst_started_at = NULL, burst_count = 0, updated_at = ${at}
      WHERE user_id = ${userId} AND id = ${id} AND status = ${from}
      RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind
    `;
    if (rows[0]) return mapRow(rows[0]);
    return this.get(userId, id);
  }

  async remove(userId: string, id: string): Promise<boolean> {
    const rows = await this.sql<{ id: string }[]>`DELETE FROM notify.price_alerts WHERE user_id = ${userId} AND id = ${id} RETURNING id`;
    return rows.length > 0;
  }

  async expireDue(at: Date): Promise<number> {
    const rows = await this.sql<{ id: string }[]>`
      UPDATE notify.price_alerts
      SET status = 'expired'
      WHERE status IN ('active', 'stopped') AND expires_at IS NOT NULL AND expires_at <= ${at}
      RETURNING id
    `;
    return rows.length;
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
        SELECT id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind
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
        RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind
      `;
      return updated ? mapRow(updated) : null;
    });
  }
}

type AlertRow = {
  id: string;
  user_id: string;
  market_id: string;
  kind: SourcedAlertKind;
  direction: AlertDirection;
  target_price: string;
  status: AlertStatus;
  fired_at: Date | null;
  created_at: Date;
  condition: AlertCondition;
  name: string | null;
  message: string | null;
  expires_at: Date | null;
  last_side: AlertSide | null;
  extra_conditions: AlertExtra[] | null;
  updated_at: Date;
  frequency: AlertFrequency;
  fire_count: number;
  last_fired_at: Date | null;
  stop_reason: AlertStopReason | null;
  burst_started_at: Date | null;
  burst_count: number;
  source: AlertPriceSource;
  channels: string[] | null;
  webhook_url: string | null;
  market_kind: string;
};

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
      RETURNING id, user_id, market_id, kind, direction, target_price, status, fired_at, created_at, condition, name, message, expires_at, last_side, extra_conditions, updated_at, frequency, fire_count, last_fired_at, stop_reason, burst_started_at, burst_count, source, channels, webhook_url, market_kind
    `;
    rows.push(mapRow(row!));
  }
  return rows;
}
