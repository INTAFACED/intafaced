import Fastify, { type FastifyInstance } from 'fastify';
import type { AnyRouter } from '@trpc/server';
import type { Principal } from '@intafaced/auth';
import { loadEnv } from '@intafaced/config';
import { partial } from '@intafaced/service-kit/testing';
import { encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { tradeEnvSchema, type Env } from '../../env.js';
import { registerPrivateRest, type PrivateRestDeps } from '../../private-rest.js';
import { createTradeRouter } from '../../router.js';
import type { TradeService } from '../../spot/trade-service.js';
import { PositionService, type PositionRow, type PositionServiceDeps } from '../position-service.js';
import { memoryMarkBook } from '../mark-source.js';

const DOOR_SECRET = 'dev-only-futures-doors-test-harness-edge-secret';
export const DOOR_USER_ID = '11111111-1111-4111-8111-111111111111';

export function tradeRouterPaths(): string[] {
  const router: AnyRouter = createTradeRouter({} as TradeService);
  return Object.keys(router._def.procedures as Record<string, unknown>).sort();
}

export function tradeEnvWith(set: Record<string, string> = {}, unset: readonly string[] = []): Env {
  const source: Record<string, unknown> = { ...process.env };
  for (const key of [...unset, ...Object.keys(set)]) delete source[key];
  Object.assign(source, set);
  return loadEnv(tradeEnvSchema, source);
}

const DOOR_MARKET_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const DOOR_NOW = new Date('2026-09-03T00:00:00.000Z');

export function storedPositionRow(over: Partial<PositionRow> = {}): PositionRow {
  return {
    id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    user_id: DOOR_USER_ID,
    market_id: DOOR_MARKET_ID,
    side: 'long',
    status: 'open',
    margin_mode: 'isolated',
    size: '1',
    entry_price: '50000',
    leverage: '10',
    client_open_id: 'open-1',
    margin_initial: '5000',
    margin_current: '5000',
    margin_asset: 'USDT',
    funding_paid: '0',
    liq_price: null,
    opened_at: new Date('2026-09-02T00:00:00.000Z'),
    closed_at: null,
    symbol: 'BTC/USDT-PERP',
    accepted_mark: '50000',
    accepted_mark_at: new Date('2026-09-02T00:00:00.000Z'),
    closing_reason: null,
    updated_at: new Date('2026-09-02T00:00:00.000Z'),
    contract_size: null,
    margin_adjust_seq: 0,
    margin_adjust_request: null,
    ...over,
  };
}

export function positionsOver(
  rows: readonly PositionRow[],
  deps: { ladder?: PositionServiceDeps['ladder']; marks?: ReturnType<typeof memoryMarkBook> } = {},
) {
  const marks = deps.marks ?? memoryMarkBook();
  const queries: string[] = [];
  const sql = Object.assign(
    (strings: TemplateStringsArray | readonly string[]) => {
      if (!Array.isArray(strings) || !('raw' in strings)) return strings;
      const text = (strings as TemplateStringsArray).join('?');
      queries.push(text);
      if (/FROM trade\.positions p/.test(text)) return Promise.resolve(rows.map((r) => ({ ...r })));
      if (/FROM trade\.futures_order_fills/.test(text)) return Promise.resolve([]);
      return Promise.reject(new Error(`positionsOver: unexpected query ${text.slice(0, 120)}`));
    },
    { begin: () => Promise.reject(new Error('positionsOver: no transactions')) },
  );
  const service = new PositionService(sql as never, {} as never, {
    marks: marks.source(),
    profitSource: null,
    now: () => DOOR_NOW,
    ...(deps.ladder ? { ladder: deps.ladder } : {}),
  });
  const feed = (price: string) => marks.set({ marketId: DOOR_MARKET_ID, price, quality: 'mid', asOfMs: DOOR_NOW.getTime() });
  return { service, marks, feed, queries };
}

export function doorHeaders(userId: string = DOOR_USER_ID): Record<string, string> {
  const principal = {
    sub: userId,
    userId,
    sid: '22222222-2222-4222-8222-222222222222',
    scopes: ['trade:read', 'trade:write'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 60_000),
  } as Principal;
  const encoded = encodePrincipal(principal);
  return {
    'x-intafaced-principal': encoded,
    'x-intafaced-principal-sig': signPrincipalHeader(encoded, DOOR_SECRET, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

export async function privateRestDoor(deps: Partial<PrivateRestDeps> = {}): Promise<FastifyInstance> {
  const app = Fastify();
  registerPrivateRest(app, partial<PrivateRestDeps>({ edgeSecret: DOOR_SECRET, serviceName: 'svc-trade', ...deps }));
  await app.ready();
  return app;
}
