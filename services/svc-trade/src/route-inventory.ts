import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { hasScope, type Scope } from '@intafaced/auth';
import { createRequestEdgeContext, type EdgeTrust } from './edge-trust.js';
import type { RequestLane } from './venue/venue-lane.js';

/**
 * What a program's key may do with a call that changes something. `trades`: it asks for an order that a wallet still has to sign, or places one of its own.
 * `stops`: it ends something that trades by itself. `only_tighter`: what it calls looks itself, and lets a key make a limit stricter and never looser.
 */
export type KeysMay = 'trades' | 'stops' | 'only_tighter';
export type RouteDeclaration =
  { readonly access: 'public' | 'private'; readonly scopes: readonly Scope[]; readonly keys?: KeysMay } | { readonly access: 'internal' };

export type InventoryRoute = { method: string; path: string } & RouteDeclaration;
type OfCallers = Exclude<RouteDeclaration, { readonly access: 'internal' }>;

declare module 'fastify' {
  interface FastifyContextConfig {
    inventory?: RouteDeclaration;
    venueLane?: RequestLane;
    /** What this read answers about a wallet nobody here has connected yet: only what is true of any wallet. */
    beforeConnecting?: (owner: string) => Promise<unknown>;
    /** Whether this call takes back an order or a permission. A person may do that on an account they signed for before. */
    takesBack?: (body: unknown) => boolean;
    /** What this says or changes about a wallet is its person's alone, also at an exchange where anybody may read an account. */
    neverPublic?: true;
  }
}

export const publicRead = { config: { inventory: { access: 'public', scopes: ['trade:read'] } } } as const;
export const privateRead = { config: { inventory: { access: 'private', scopes: ['trade:read'] } } } as const;
export const privateWrite = { config: { inventory: { access: 'private', scopes: ['trade:write'] } } } as const;
export const orderWrite = {
  config: { inventory: { access: 'private', scopes: ['trade:write'] }, venueLane: 'order' },
} as const;
/** A stop that is set, moved or taken back asks from its first read on in the room kept for getting out, like the order it ends in. */
export const stopWrite = {
  config: { inventory: { access: 'private', scopes: ['trade:write'] }, venueLane: 'exit' },
} as const;
/** It changes nothing, and is no GET only because of what it is asked with: a page asks for it again and again while somebody writes. */
export const asksOnly = <C extends object>({ config }: { readonly config: C }) => ({ config: { ...config, venueLane: 'person' as const } });
/** Nothing said, a key never makes a call that changes something. So a new one is the person's own until somebody says here what a key may do with it. */
export const letsKeys = <C extends { readonly inventory: OfCallers }>(may: KeysMay, { config }: { readonly config: C }) => ({
  config: { ...config, inventory: { ...config.inventory, keys: may } },
});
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
  const edgeContext = createRequestEdgeContext({ secret: deps.edgeSecret, ...deps.edgeTrust, serviceName: deps.serviceName });
  const routes: InventoryRoute[] = [];

  const keyScopeGate = ({ scopes, keys }: OfCallers, isChange: boolean) =>
    async function keyScope(req: FastifyRequest, reply: FastifyReply) {
      const principal = edgeContext(req).principal;
      if (!principal?.kid) return;
      if (isChange && keys === undefined)
        return reply.code(403).send({
          code: 'PermissionDenied',
          message: 'An API key cannot do this. Change this in the app.',
          intafacedCode: 'scope.interactive_only',
          docs: '/developers/permissions',
          sent: false,
        });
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
      routes.push({
        method,
        path: options.url,
        ...(declared.access === 'internal' ? declared : { access: declared.access, scopes: declared.scopes }),
      });
    }
    if (declared.access === 'internal') return;
    const gate = keyScopeGate(
      declared,
      methods.some((method) => method !== 'GET'),
    );
    const existing = options.onRequest;
    options.onRequest = existing === undefined ? [gate] : [gate, ...(Array.isArray(existing) ? existing : [existing])];
  });

  app.get(ROUTE_INVENTORY_PATH, publicRead, async (_req, reply) => reply.code(200).send({ routes }));

  return () => routes;
}
