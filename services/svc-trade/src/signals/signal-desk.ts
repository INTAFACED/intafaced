import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Sql } from 'postgres';
import { SIGNAL_ALERT_ORDER_FIELDS, signalAlertOrderSchema } from '@intafaced/contracts/trade-signal-alerts';
import { formatAmount, parseAmount, type Amount } from '@intafaced/ledger-client';
import type { PlaceUserOrderIntent } from '@intafaced/venue-contracts';
import type { Principal } from '@intafaced/auth';
import { captureAlgoPlaceGrant, parseAlgoPlaceGrant, principalFromAlgoGrant } from '../algo/durable-principal.js';
import { assertPlaceEligible } from '../spot/place-eligibility.js';

export const SIGNAL_INTAKE_PATH = '/api/v1/signals/webhook';
const TOKEN_BYTES = 24;
const LIST_MAX = 100;
const MAX_AGE_LIMIT_SECONDS = 3600;
const WEBHOOK_DAYS_LIMIT = 366;
const ORDER_FIELD_REFUSAL: Record<(typeof SIGNAL_ALERT_ORDER_FIELDS)[number], string> = {
  side: 'side is required: buy or sell',
  amount: 'amount is required: a decimal quantity, as a string',
  price: 'price is required: the worst price the order accepts, as a decimal string',
};

export class SignalError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
    readonly field?: string,
  ) {
    super(message);
    this.name = 'SignalError';
  }
}

export interface SignalWebhookView {
  readonly webhookId: string;
  readonly symbol: string;
  readonly venueOwner: string;
  readonly path: string;
  readonly tokenPrefix: string;
  readonly state: 'active' | 'paused' | 'ended';
  readonly createdAt: string;
}

export interface SignalIntentView {
  readonly alertId: string;
  readonly action: 'open' | 'close';
  readonly side: 'buy' | 'sell';
  readonly sizing: { readonly kind: 'quantity'; readonly value: string };
  readonly status: 'pending' | 'prepared' | 'refused' | 'unknown';
  readonly actionKey: string | null;
  readonly venueClientOrderId: string | null;
  readonly code: string | null;
  readonly createdAt: string;
}

export interface SignalPorts {
  readonly sql: Sql;
  readonly now: () => Date;
  venueMarkets(): Promise<readonly string[] | null>;
  liveTier(userId: string): Promise<Principal['tier']>;
  admitStart(principal: Principal, businessId: string, payload: unknown): Promise<unknown>;
  admitAlert(principal: Principal, businessId: string, payload: unknown, webhookId: string): Promise<unknown>;
  prepareOrder(
    principal: Principal,
    input: { owner: string; intent: PlaceUserOrderIntent },
  ): Promise<{ ok: true; actionKey: string; venueClientOrderId: string | null } | { ok: false; code: string }>;
  readonly maxAlertAgeSeconds: number | null;
  readonly webhookDays: number | null;
}

export function parseSignalMaxAge(raw: string | undefined): number | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const n = /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isInteger(n) || n < 1 || n > MAX_AGE_LIMIT_SECONDS) {
    throw new Error(`TRADE_SIGNAL_MAX_ALERT_AGE_SECONDS must be whole seconds, 1 to ${MAX_AGE_LIMIT_SECONDS}, or blank`);
  }
  return n;
}

export function parseSignalWebhookDays(raw: string | undefined): number | null {
  const value = (raw ?? '').trim();
  if (!value) return null;
  const n = /^\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isInteger(n) || n < 1 || n > WEBHOOK_DAYS_LIMIT) {
    throw new Error(`TRADE_SIGNAL_WEBHOOK_DAYS must be whole days, 1 to ${WEBHOOK_DAYS_LIMIT}, or blank`);
  }
  return n;
}

function scaledOrRefuse(text: string, field: 'amount' | 'price'): Amount {
  try {
    return parseAmount(text);
  } catch {
    throw new SignalError(ORDER_FIELD_REFUSAL[field], 'trade.signal_format_invalid', 400, field);
  }
}

const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

function idFor(key: string): string {
  const h = sha256(key);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

export function canonicalSymbol(raw: string): string | null {
  const v = raw.trim().toUpperCase().replace(/[/_]/g, '-');
  if (/^[A-Z0-9]{2,15}-[A-Z0-9]{2,15}$/.test(v)) return v;
  const quote = ['USDT', 'USDC', 'USD', 'EUR', 'BTC', 'ETH'].find((q) => v.endsWith(q) && v.length > q.length);
  return quote ? `${v.slice(0, -quote.length)}-${quote}` : null;
}

const OWNER_RE = /^0x[0-9a-f]{40}$/;

interface WebhookRow {
  id: string;
  user_id: string;
  symbol: string;
  venue_owner: string;
  region: string;
  token_hash: string;
  token_prefix: string;
  place_grant: unknown;
  grant_expires_at: Date;
  state: 'active' | 'paused' | 'ended';
  created_at: Date;
}

interface IntentRow {
  alert_id: string;
  action: 'open' | 'close';
  side: 'buy' | 'sell';
  sizing: { kind: 'quantity'; value: string };
  status: SignalIntentView['status'];
  action_key: string | null;
  venue_client_order_id: string | null;
  code: string | null;
  created_at: Date;
}

const webhookView = (row: WebhookRow): SignalWebhookView => ({
  webhookId: row.id,
  symbol: row.symbol,
  venueOwner: row.venue_owner,
  path: `${SIGNAL_INTAKE_PATH}/${row.id}`,
  tokenPrefix: row.token_prefix,
  state: row.state,
  createdAt: row.created_at.toISOString(),
});

const intentView = (row: IntentRow): SignalIntentView => ({
  alertId: row.alert_id,
  action: row.action,
  side: row.side,
  sizing: row.sizing,
  status: row.status,
  actionKey: row.action_key,
  venueClientOrderId: row.venue_client_order_id,
  code: row.code,
  createdAt: row.created_at.toISOString(),
});

export interface AlertReply {
  readonly status: number;
  readonly body: Record<string, unknown>;
}

const refusal = (err: SignalError): AlertReply => ({
  status: err.status,
  body: { ok: false, code: err.code, message: err.message, ...(err.field ? { field: err.field } : {}) },
});

const signalBusinessId = (webhookId: string) => `signal:${webhookId}`;

const signalOrderKey = (webhookId: string, alertId: string) => `signal-order:${webhookId}:${alertId}`;

export class SignalDesk {
  constructor(private readonly ports: SignalPorts) {}

  async create(
    principal: Principal,
    input: { symbol: string; venueOwner: string; clientRequestId: string },
    region: string,
  ): Promise<SignalWebhookView & { readonly token: string | null }> {
    const days = this.ports.webhookDays;
    if (days === null)
      throw new SignalError('The platform has not set how long a webhook may place orders', 'trade.signal_webhook_life_not_set', 412);
    const symbol = canonicalSymbol(input.symbol);
    if (!symbol) throw new SignalError('Market is not a symbol such as BTC-USDC', 'trade.signal_symbol_invalid', 400, 'symbol');
    const owner = input.venueOwner.trim().toLowerCase();
    if (!OWNER_RE.test(owner))
      throw new SignalError(
        'The venue account is your wallet address, 0x and 40 hex digits',
        'trade.signal_owner_invalid',
        400,
        'venueOwner',
      );
    const requestId = input.clientRequestId.trim();
    if (!/^[A-Za-z0-9:._-]{8,120}$/.test(requestId)) {
      throw new SignalError(
        'clientRequestId must be 8 to 120 letters, digits or : . _ -',
        'trade.signal_request_key_invalid',
        400,
        'clientRequestId',
      );
    }
    const [existing] = await this.ports.sql<WebhookRow[]>`
      SELECT * FROM trade.signal_webhooks WHERE user_id = ${principal.userId} AND client_request_id = ${requestId}`;
    if (existing) return { ...webhookView(existing), token: null };
    const markets = await this.ports.venueMarkets();
    if (markets === null)
      throw new SignalError('Venue trading is not switched on, so an alert has nowhere to trade', 'trade.signal_venue_off', 412);
    if (!markets.includes(symbol))
      throw new SignalError(`${symbol} is not a venue market we list`, 'trade.signal_symbol_invalid', 400, 'symbol');
    const grant = captureAlgoPlaceGrant(principal);
    const token = randomBytes(TOKEN_BYTES).toString('base64url');
    const now = this.ports.now();
    const expires = new Date(now.getTime() + days * 86_400_000);
    const webhookId = idFor(`signal-webhook:${principal.userId}:${requestId}`);
    await this.ports.admitStart(principal, signalBusinessId(webhookId), {
      webhookId,
      symbol,
      venueOwner: owner,
      expiresAt: expires.toISOString(),
    });
    const [row] = await this.ports.sql<WebhookRow[]>`
      INSERT INTO trade.signal_webhooks
        (id, user_id, client_request_id, symbol, venue_owner, region, token_hash, token_prefix, place_grant, grant_expires_at, state, created_at, updated_at)
      VALUES (${webhookId}, ${principal.userId}, ${requestId}, ${symbol}, ${owner}, ${region}, ${sha256(token)}, ${token.slice(0, 6)},
        ${this.ports.sql.json(grant as never)}, ${expires.toISOString()}, 'active', ${now.toISOString()}, ${now.toISOString()})
      ON CONFLICT DO NOTHING
      RETURNING *`;
    if (!row) {
      const [raced] = await this.ports.sql<WebhookRow[]>`
        SELECT * FROM trade.signal_webhooks WHERE user_id = ${principal.userId} AND client_request_id = ${requestId}`;
      return { ...webhookView(raced!), token: null };
    }
    return { ...webhookView(row), token };
  }

  async list(principal: Principal): Promise<SignalWebhookView[]> {
    const rows = await this.ports.sql<WebhookRow[]>`
      SELECT * FROM trade.signal_webhooks WHERE user_id = ${principal.userId} ORDER BY created_at DESC, id DESC LIMIT ${LIST_MAX}`;
    return rows.map(webhookView);
  }

  async intents(principal: Principal, webhookId: string): Promise<{ items: SignalIntentView[] }> {
    const hook = await this.owned(principal, webhookId);
    const rows = await this.ports.sql<IntentRow[]>`
      SELECT * FROM trade.signal_intents WHERE webhook_id = ${hook.id} ORDER BY created_at ASC, id ASC LIMIT ${LIST_MAX * 5}`;
    return { items: rows.map(intentView) };
  }

  async ingest(webhookId: string, raw: unknown): Promise<AlertReply> {
    try {
      return await this.ingestOrRefuse(webhookId, raw);
    } catch (err) {
      if (err instanceof SignalError) return refusal(err);
      throw err;
    }
  }

  private async ingestOrRefuse(webhookId: string, raw: unknown): Promise<AlertReply> {
    const body = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const authFailed = new SignalError('The webhook token is not valid', 'trade.signal_auth_failed', 403);
    if (!/^[0-9a-f-]{36}$/i.test(webhookId)) throw authFailed;
    const [hook] = await this.ports.sql<WebhookRow[]>`SELECT * FROM trade.signal_webhooks WHERE id = ${webhookId}`;
    const token = typeof body.token === 'string' ? body.token : '';
    const presented = Buffer.from(sha256(token), 'hex');
    const held = Buffer.from(hook?.token_hash ?? sha256(`absent:${webhookId}`), 'hex');
    if (!hook || !token || !timingSafeEqual(presented, held)) throw authFailed;

    const maxAge = this.ports.maxAlertAgeSeconds;
    if (maxAge === null) throw new SignalError('The platform has not set how old an alert may be', 'trade.signal_latency_not_set', 503);
    const sent = typeof body.time === 'string' ? Date.parse(body.time) : Number.NaN;
    if (!Number.isFinite(sent))
      throw new SignalError('time is required: when the alert fired, as an ISO time', 'trade.signal_format_invalid', 400, 'time');
    const now = this.ports.now();
    if (now.getTime() - sent > maxAge * 1000) {
      throw new SignalError(`The alert is older than ${maxAge} seconds (stale), so it was not used`, 'trade.signal_stale', 400);
    }
    const alertId = typeof body.alertId === 'string' ? body.alertId.trim() : '';
    if (!alertId || alertId.length > 120)
      throw new SignalError('alertId is required (1 to 120 characters)', 'trade.signal_format_invalid', 400, 'alertId');

    const [stored] = await this.ports.sql<Array<{ status: number; body: Record<string, unknown> }>>`
      SELECT status, body FROM trade.signal_alert_results WHERE webhook_id = ${hook.id} AND alert_id = ${alertId}`;
    if (stored) return { status: stored.status, body: stored.body };

    if (hook.state === 'paused') throw new SignalError('This webhook is paused', 'trade.signal_paused', 409);
    if (hook.state === 'ended') throw new SignalError('This webhook has ended', 'trade.signal_webhook_ended', 410);

    const parsed = signalAlertOrderSchema.safeParse(body);
    if (!parsed.success) {
      const bad = new Set(parsed.error.issues.map((issue) => issue.path[0]));
      const field = SIGNAL_ALERT_ORDER_FIELDS.find((name) => bad.has(name)) ?? 'side';
      throw new SignalError(ORDER_FIELD_REFUSAL[field], 'trade.signal_format_invalid', 400, field);
    }
    const { side } = parsed.data;
    const qty = scaledOrRefuse(parsed.data.amount, 'amount');
    if (qty <= 0n) throw new SignalError('amount must be above zero', 'trade.signal_format_invalid', 400, 'amount');
    const price = scaledOrRefuse(parsed.data.price, 'price');
    if (price <= 0n) throw new SignalError('price must be above zero', 'trade.signal_format_invalid', 400, 'price');

    const key = `signal.alert:${hook.id}:${alertId}:open`;
    const at = now.toISOString();
    await this.ports.sql`
      INSERT INTO trade.signal_intents (id, webhook_id, alert_id, action, intent_key, side, sizing, status, created_at, updated_at)
      VALUES (${idFor(key)}, ${hook.id}, ${alertId}, 'open', ${key}, ${side},
        ${this.ports.sql.json({ kind: 'quantity', value: formatAmount(qty) } as never)}, 'pending', ${at}, ${at})
      ON CONFLICT DO NOTHING`;
    let status: SignalIntentView['status'];
    let actionKey: string | null = null;
    let venueClientOrderId: string | null = null;
    let code: string | null = null;
    try {
      const grant = parseAlgoPlaceGrant(hook.place_grant);
      if (!grant) throw new SignalError('This webhook holds no place grant', 'trade.signal_grant_unavailable', 422);
      const principal = principalFromAlgoGrant({ userId: hook.user_id, grant, expiresAt: hook.grant_expires_at, now });
      assertPlaceEligible({ tier: await this.ports.liveTier(hook.user_id), region: hook.region });
      const intent: PlaceUserOrderIntent = {
        kind: 'place_order',
        symbol: hook.symbol,
        side,
        type: 'market',
        amount: qty,
        price,
        timeInForce: 'IOC',
        reduceOnly: false,
        clientOrderKey: signalOrderKey(hook.id, alertId),
        builderFee: null,
      };
      await this.ports.admitAlert(
        principal,
        intent.clientOrderKey,
        { webhookId: hook.id, alertId, symbol: hook.symbol, side, amount: formatAmount(qty), price: formatAmount(price) },
        hook.id,
      );
      const prepared = await this.ports.prepareOrder(principal, { owner: hook.venue_owner, intent });
      if (prepared.ok) {
        status = 'prepared';
        actionKey = prepared.actionKey;
        venueClientOrderId = prepared.venueClientOrderId;
      } else {
        status = 'refused';
        code = prepared.code;
      }
    } catch (err) {
      code =
        (err as { code?: unknown })?.code && typeof (err as { code: unknown }).code === 'string' ? (err as { code: string }).code : null;
      status = code ? 'refused' : 'unknown';
    }
    await this.ports.sql`
      UPDATE trade.signal_intents SET status = ${status}, action_key = ${actionKey}, venue_client_order_id = ${venueClientOrderId}, code = ${code}, updated_at = ${this.ports.now().toISOString()}
      WHERE intent_key = ${key}`;
    const reply: AlertReply = {
      status: status === 'prepared' ? 200 : status === 'refused' ? 422 : 202,
      body: {
        ok: status === 'prepared',
        alertId,
        intents: [{ action: 'open', side, status, actionKey, venueClientOrderId, code }],
        ...(status === 'prepared' ? { next: 'sign the prepared order in your wallet and send it: POST /api/v1/venue/submit' } : {}),
      },
    };
    if (status !== 'unknown') {
      await this.ports.sql`
        INSERT INTO trade.signal_alert_results (webhook_id, alert_id, status, body, created_at)
        VALUES (${hook.id}, ${alertId}, ${reply.status}, ${this.ports.sql.json(reply.body as never)}, ${at})
        ON CONFLICT (webhook_id, alert_id) DO NOTHING`;
      const [kept] = await this.ports.sql<Array<{ status: number; body: Record<string, unknown> }>>`
        SELECT status, body FROM trade.signal_alert_results WHERE webhook_id = ${hook.id} AND alert_id = ${alertId}`;
      if (kept) return { status: kept.status, body: kept.body };
    }
    return reply;
  }

  private async owned(principal: Principal, webhookId: string): Promise<WebhookRow> {
    if (!/^[0-9a-f-]{36}$/i.test(webhookId)) throw new SignalError('Webhook not found', 'trade.signal_webhook_not_found', 404);
    const [row] = await this.ports.sql<WebhookRow[]>`
      SELECT * FROM trade.signal_webhooks WHERE id = ${webhookId} AND user_id = ${principal.userId}`;
    if (!row) throw new SignalError('Webhook not found', 'trade.signal_webhook_not_found', 404);
    return row;
  }
}
