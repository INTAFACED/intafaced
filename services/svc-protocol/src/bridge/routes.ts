import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isExplicitDevOrTest } from '@intafaced/config';
import { z } from 'zod';
import {
  BRIDGE_ROUTE_KIND_FORBIDDEN,
  BRIDGE_ROUTES_INVALID,
  BRIDGE_ROUTES_UNSET,
  bridgeRouteSchema,
  type BridgeRoute,
} from '@intafaced/contracts/protocol-bridge';

const bridgeRoutesPath = join(dirname(fileURLToPath(import.meta.url)), '../../deployments/bridge-routes.json');

export class BridgeRoutesError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'BridgeRoutesError';
  }
}

function parseBridgeRoutes(json: unknown): BridgeRoute[] {
  if (!Array.isArray(json)) throw new BridgeRoutesError(BRIDGE_ROUTES_INVALID, 'the route table must be a list');
  for (const row of json) {
    for (const end of ['from', 'to'] as const) {
      const kind = (row as Record<string, { kind?: unknown } | undefined> | null)?.[end]?.kind;
      if (kind === 'mainnet' || kind === 'intachain')
        throw new BridgeRoutesError(BRIDGE_ROUTE_KIND_FORBIDDEN, `a route cannot end on a ${String(kind)} chain`);
    }
  }
  const parsed = z.array(bridgeRouteSchema).safeParse(json);
  if (!parsed.success) throw new BridgeRoutesError(BRIDGE_ROUTES_INVALID, parsed.error.issues[0]?.message ?? 'invalid route');
  const seen = new Set<string>();
  for (const route of parsed.data) {
    if (route.from.chainId === route.to.chainId)
      throw new BridgeRoutesError(BRIDGE_ROUTES_INVALID, `a route from chain ${route.from.chainId} to itself is not a bridge`);
    const key = `${route.from.chainId}:${route.to.chainId}:${route.token}`;
    if (seen.has(key)) throw new BridgeRoutesError(BRIDGE_ROUTES_INVALID, `route ${key} is listed twice`);
    seen.add(key);
  }
  return parsed.data;
}

export function listBridgeRoutes(load: () => unknown = () => JSON.parse(readFileSync(bridgeRoutesPath, 'utf8'))): BridgeRoute[] {
  const routes = parseBridgeRoutes(load());
  if (routes.length === 0) throw new BridgeRoutesError(BRIDGE_ROUTES_UNSET, 'the owner has published no bridge route');
  return routes;
}

export const TEST_BRIDGE_ROUTES: readonly BridgeRoute[] = Object.freeze([
  {
    from: { chainId: 84532, name: 'TEST chain', kind: 'local' },
    to: { chainId: 31337, name: 'TEST chain B', kind: 'local' },
    token: 'TUSDC',
    provider: 'TEST provider',
  },
]);

export function bridgeRoutesLoader(env: Record<string, string | undefined> = process.env): (() => unknown) | undefined {
  const value = env.PROTOCOL_BRIDGE_ROUTES?.trim() ?? '';
  if (!value) return undefined;
  if (value !== 'TEST') throw new Error(`PROTOCOL_BRIDGE_ROUTES may only be blank or TEST, got "${value}". Refusing to boot.`);
  if (!isExplicitDevOrTest(env.APP_ENV))
    throw new Error(`PROTOCOL_BRIDGE_ROUTES=TEST but APP_ENV=${env.APP_ENV ?? '(unset)'} is not the local test stack. Refusing to boot.`);
  return () => structuredClone(TEST_BRIDGE_ROUTES);
}
