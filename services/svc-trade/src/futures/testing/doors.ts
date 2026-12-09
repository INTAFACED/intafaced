/**
 * Test-only doors. Not imported by production modules.
 *
 * The futures tests ask the service's real doors what they offer: the tRPC router's mounted procedures, and the
 * private REST app built from its own `registerPrivateRest` with only the deps a test hands it. A test that asks
 * "is this mounted, and what does it answer" calls these instead of reading the router's or the app's source.
 */
import type { AnyRouter } from '@trpc/server';
import { loadEnv } from '@intafaced/config';
import { tradeEnvSchema, type Env } from '../../env.js';
import { createTradeRouter } from '../../router.js';
import type { TradeService } from '../../spot/trade-service.js';

/** Every procedure path the trade router mounts (`orders.create`, …), with no optional desk wired. */
export function tradeRouterPaths(): string[] {
  const router: AnyRouter = createTradeRouter({} as TradeService);
  return Object.keys(router._def.procedures as Record<string, unknown>).sort();
}

/**
 * The service's env as its own schema parses it, with `unset` keys removed from the process env and `set` keys given.
 * What the host reads for a variable nobody set is the schema's answer here.
 */
export function tradeEnvWith(set: Record<string, string> = {}, unset: readonly string[] = []): Env {
  const source: Record<string, unknown> = { ...process.env };
  for (const key of [...unset, ...Object.keys(set)]) delete source[key];
  Object.assign(source, set);
  return loadEnv(tradeEnvSchema, source);
}
