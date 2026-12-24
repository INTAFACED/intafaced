import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { hasScope, type Scope } from '@intafaced/auth';
import type { EdgeRequest } from '@intafaced/contracts';
import { createEdgeContext } from '@intafaced/contracts/edge';
import type { EdgeTrust } from './edge-trust.js';
import type { RequestLane } from './venue/venue-lane.js';

export type RouteDeclaration =
  { readonly access: 'public' | 'private'; readonly scopes: readonly Scope[] } | { readonly access: 'internal' };

export type InventoryRoute = { method: string; path: string } & RouteDeclaration;

declare module 'fastify' {
  interface FastifyContextConfig {
    inventory?: RouteDeclaration;
    venueLane?: RequestLane;
    /** What this read answers about a wallet nobody here has connected yet: only what is true of any wallet. */
    beforeConnecting?: (owner: string) => Promise<unknown>;
    /** Whether this call takes back an order or a permission. A person may do that on an account they signed for before. */
    takesBack?: (body: unknown) => boolean;
  }
}

export const publicRead = { config: { inventory: { access: 'public', scopes: ['trade:read'] } } } as const;
export const publicWrite = { config: { inventory: { access: 'public', scopes: ['trade:write'] } } } as const;
export const privateRead = { config: { inventory: { access: 'private', scopes: ['trade:read'] } } } as const;
export const privateWrite = { config: { inventory: { access: 'private', scopes: ['trade:write'] } } } as const;
export const orderWrite = {
  config: { inventory: { access: 'private', scopes: ['trade:write'] }, venueLane: 'order' },
} as const;
export const internalRoute = { config: { inventory: { access: 'internal' } } } as const;
export const privateWith = (...scopes: Scope[]) => ({ config: { inventory: { access: 'private' as const, scopes } } });

const ROUTE_INVENTORY_PATH = '/api/v1/routes';

const TRADE_ROUTE_UNDECLARED = 'trade.route_undeclared';
const TRADE_ROUTE_SCOPE_MISMATCH = 'trade.route_scope_mismatch';

const isApiV1 = (url: string) => url === '/api/v1' || url.startsWith('/api/v1/');

const methodScope = (method: string): Scope => (method === 'GET' ? 'trade:read' : 'trade:write');

export interface RouteInventoryDeps {
  edgeSecret?: string | undefined;
  edgeTrust?: EdgeTrust;
  serviceName: string;
}

export function installRouteInventory(app: FastifyInstance, deps: RouteInventoryDeps): () => readonly InventoryRoute[] {
  const edgeContext = createEdgeContext({ secret: deps.edgeSecret, ...deps.edgeTrust, serviceName: deps.serviceName });
  const routes: InventoryRoute[] = [];

  const keyScopeGate = (scopes: readonly Scope[]) =>
    async function keyScope(req: FastifyRequest, reply: FastifyReply) {
      const edgeReq: EdgeRequest = { headers: req.headers as Record<string, string | string[] | undefined>, id: req.id };
      const principal = edgeContext(edgeReq).principal;
      if (!principal?.kid) return;
      const missing = scopes.find((scope) => !hasScope(principal.scopes, scope));
      if (missing === undefined) return;
      return reply.code(403).send({
        code: 'PermissionDenied',
        message: `Scope "${missing}" is required`,
        intafacedCode: 'scope.denied',
        docs: '/developers/permissions',
      });
    };

  app.addHook('onRoute', (options) => {
    if (!isApiV1(options.url)) return;
    const methods = (Array.isArray(options.method) ? options.method : [options.method]).filter((method) => method !== 'HEAD');
    if (methods.length === 0) return;
    const declared = options.config?.inventory;
    if (!declared) throw new Error(`${TRADE_ROUTE_UNDECLARED}: ${methods.join(',')} ${options.url} declares no access`);
    for (const method of methods) {
      if (declared.access !== 'internal' && !declared.scopes.includes(methodScope(method))) {
        throw new Error(`${TRADE_ROUTE_SCOPE_MISMATCH}: ${method} ${options.url} must declare ${methodScope(method)}`);
      }
      routes.push({ method, path: options.url, ...declared });
    }
    if (declared.access === 'internal') return;
    const gate = keyScopeGate(declared.scopes);
    const existing = options.onRequest;
    options.onRequest = existing === undefined ? [gate] : [gate, ...(Array.isArray(existing) ? existing : [existing])];
  });

  app.get(ROUTE_INVENTORY_PATH, publicRead, async (_req, reply) => reply.code(200).send({ routes }));

  return () => routes;
}
