import type { AnyRouter } from '@trpc/server';
import { loadEnv } from '@intafaced/config';
import { tradeEnvSchema, type env } from '../../env.js';
import { createTradeRouter } from '../../router.js';
import type { TradeService } from '../../spot/trade-service.js';

export function tradeRouterPaths(): string[] {
  const router: AnyRouter = createTradeRouter({} as TradeService);
  return Object.keys(router._def.procedures as Record<string, unknown>).sort();
}

export function tradeEnvWith(set: Record<string, string> = {}, unset: readonly string[] = []): typeof env {
  const source: Record<string, unknown> = { ...process.env };
  for (const key of [...unset, ...Object.keys(set)]) delete source[key];
  Object.assign(source, set);
  return loadEnv(tradeEnvSchema, source);
}
