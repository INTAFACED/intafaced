import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { isApiKeyPrincipal, type Principal } from '@intafaced/auth';
import { createEdgeContext } from '@intafaced/contracts/edge';
import type { EdgeTrust } from '../edge-trust.js';
import type { AgentConnectionStore } from './agent-connection-store.js';

export const AGENT_ORDERS_PATH = '/api/v1/venue/agent/orders' as const;

export const AGENT_KEY_CONFINED_CODE = 'auth.scope_denied' as const;

export const AGENT_KEY_CHECK_UNAVAILABLE_CODE = 'trade.agent_key_check_unavailable' as const;

const ALLOWED_ASSISTANT_ROUTES: ReadonlySet<string> = new Set([`POST ${AGENT_ORDERS_PATH}`]);

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function isConfinedAgentKey(connections: Pick<AgentConnectionStore, 'latest'>, principal: Principal): Promise<boolean> {
  if (!isApiKeyPrincipal(principal) || principal.sub_account) return false;
  const keyId = (principal.kid ?? '').toLowerCase();
  if (!UUID_RE.test(keyId)) return false;
  const connection = await connections.latest(keyId);
  return connection !== null && connection.userId === principal.userId;
}

interface AgentKeyConfinementDeps {
  readonly edgeSecret?: string | undefined;
  readonly edgeTrust?: EdgeTrust;
  readonly serviceName: string;
  readonly confined: (principal: Principal) => Promise<boolean>;
}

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
