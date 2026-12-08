import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isApiKeyPrincipal, type Principal } from '@intafaced/auth';
import { createEdgeContext } from '@intafaced/contracts/edge';
import type { EdgeTrust } from '../edge-trust.js';
import type { AgentConnectionStore } from './agent-connection-store.js';

/**
 * Confinement for API keys that trade a capped agent account (J-agents-21 #9).
 *
 * One Fastify `onRequest` gate covers every REST route and every `/trpc` procedure on svc-trade, refusing by default
 * with 403 `auth.scope_denied`. Only the assistant's own routes (`ALLOWED_ASSISTANT_ROUTES`) are allowed; everything
 * else — recurring buys, algo/TWAP reads/amends/cancels, venue reads/writes, tRPC bots and risk settings, and any new
 * route added later — is refused before parsing or entering a handler.
 *
 * Confinement is sticky for the lifetime of the key: `isConfinedAgentKey` reads `connections.latest(keyId)`, never
 * `active(keyId)`. Rows in `trade.user_venue_agent_connections` are never deleted, so ending a connection (manual
 * revoke, self-freeze, or support freeze) never restores main-account access to the key.
 */

export const AGENT_ORDERS_PATH = '/api/v1/venue/agent/orders' as const;

/** The refusal a confined agent key gets on every route outside `ALLOWED_ASSISTANT_ROUTES` (J-agents-21 #9). */
export const AGENT_KEY_CONFINED_CODE = 'auth.scope_denied' as const;

/** Fail-closed refusal when the connection store cannot be read (503 + Retry-After). */
export const AGENT_KEY_CHECK_UNAVAILABLE_CODE = 'trade.agent_key_check_unavailable' as const;

/** The exact HTTP method and matched Fastify route patterns a confined agent key may reach. */
const ALLOWED_ASSISTANT_ROUTES: ReadonlySet<string> = new Set([`POST ${AGENT_ORDERS_PATH}`, `GET /api/v1/venue/balances`]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * True when `principal` is an API key that is or was ever connected to one of its person's agent accounts.
 * A session principal, an anonymous caller, or a key that has never been connected returns false.
 */
export async function isConfinedAgentKey(connections: Pick<AgentConnectionStore, 'latest'>, principal: Principal): Promise<boolean> {
  if (!isApiKeyPrincipal(principal) || principal.sub_account) return false;
  const keyId = (principal.kid ?? '').toLowerCase();
  if (!UUID_RE.test(keyId)) return false;
  const connection = await connections.latest(keyId);
  return connection !== null && connection.userId === principal.userId;
}

interface AgentKeyConfinementDeps {
  /** Shared EDGE_PRINCIPAL_SECRET / Ed25519 trust — the same boundary as tRPC and route-inventory. */
  readonly edgeSecret: string;
  readonly edgeTrust?: EdgeTrust;
  readonly serviceName: string;
  /** True when this API-key principal is confined to the assistant's own routes. */
  readonly confined: (principal: Principal) => Promise<boolean>;
}

/**
 * Install the single default-deny confinement gate on `app` before routes and `fastifyTRPCPlugin` are registered so
 * Fastify runs it on every REST route, every `/trpc` procedure (including batches), and unmatched paths.
 */
export function installAgentKeyConfinement(app: FastifyInstance, deps: AgentKeyConfinementDeps): void {
  const edgeContext = createEdgeContext({ secret: deps.edgeSecret, ...deps.edgeTrust, serviceName: deps.serviceName });

  app.addHook('onRequest', async (req: FastifyRequest, reply: FastifyReply) => {
    const route = req.routeOptions.url;
    if (route !== undefined && ALLOWED_ASSISTANT_ROUTES.has(`${req.method.toUpperCase()} ${route}`)) return;

    const principal = edgeContext(req).principal;
    if (!principal?.kid) return;

    let confined: boolean;
    try {
      confined = await deps.confined(principal);
    } catch {
      reply.header('retry-after', '1');
      return reply.code(503).send({
        code: 'ExchangeNotAvailable',
        message: 'whether this key is an agent account key could not be read just now; nothing was done',
        intafacedCode: AGENT_KEY_CHECK_UNAVAILABLE_CODE,
      });
    }
    if (!confined) return;

    return reply.code(403).send({
      code: 'PermissionDenied',
      message:
        "this key is your assistant's: it trades its agent account and can't move money, withdraw, or read or act on any other account",
      intafacedCode: AGENT_KEY_CONFINED_CODE,
    });
  });
}
