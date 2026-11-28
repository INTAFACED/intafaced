/**
 * Test-only: one signed trading user (read and write scopes) at the edge, as svc-trade's doors read it.
 *
 * `signedTradeCaller` calls the tRPC router as that user over the trade service the test hands it. `signedEdgeHeaders`
 * signs the same user's headers with a given edge secret, for a booted service (whose secret is the test env's). The
 * harness's own secret is a dev-only test value, not a credential.
 *
 * Imported by tests only.
 */
import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { createTradeRouter } from '../../router.js';
import type { TradeService } from '../../spot/trade-service.js';

const HARNESS_EDGE_SECRET = 'dev-only-futures-router-harness-edge-secret';
const USER = '11111111-1111-4111-8111-111111111111';

// The router's procedures as a test calls them; their own types are the router's, which this harness does not repeat.
type AnyCaller = Record<string, Record<string, (input?: unknown) => Promise<unknown>>>;

/** Signed edge headers for one trading user, signed with `secret`. */
export function signedEdgeHeaders(secret: string, userId = USER): Record<string, string> {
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
    'x-intafaced-principal-sig': signPrincipalHeader(encoded, secret, 'DE'),
    'x-intafaced-region': 'DE',
  };
}

/** Signed headers for the booted service: its edge secret is the test env's own (vitest.config.ts). */
export function bootHeaders(userId = USER): Record<string, string> {
  const secret = process.env.EDGE_PRINCIPAL_SECRET;
  if (!secret) throw new Error('the test env sets EDGE_PRINCIPAL_SECRET (vitest.config.ts)');
  return signedEdgeHeaders(secret, userId);
}

export function signedTradeCaller(trade: TradeService, userId = USER): AnyCaller {
  const context = createEdgeContext({ secret: HARNESS_EDGE_SECRET, serviceName: 'svc-trade' });
  return createTradeRouter(trade).createCaller(
    context({ headers: signedEdgeHeaders(HARNESS_EDGE_SECRET, userId), id: 'req-futures-router-harness' }),
  ) as unknown as AnyCaller;
}
