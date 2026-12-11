import type { Principal } from '@intafaced/auth';
import { createEdgeContext, encodePrincipal, signPrincipalHeader } from '@intafaced/contracts/edge';
import { createTradeRouter } from '../../router.js';
import type { TradeService } from '../../spot/trade-service.js';

const HARNESS_EDGE_SECRET = 'dev-only-futures-router-harness-edge-secret';
const USER = '11111111-1111-4111-8111-111111111111';

function signedEdgeHeaders(secret: string, userId = USER): Record<string, string> {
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

export function bootHeaders(userId = USER): Record<string, string> {
  const secret = process.env.EDGE_PRINCIPAL_SECRET;
  if (!secret) throw new Error('the test env sets EDGE_PRINCIPAL_SECRET (vitest.config.ts)');
  return signedEdgeHeaders(secret, userId);
}

export function signedTradeCaller(trade: TradeService, userId = USER) {
  const context = createEdgeContext({ secret: HARNESS_EDGE_SECRET, serviceName: 'svc-trade' });
  return createTradeRouter(trade).createCaller(
    context({ headers: signedEdgeHeaders(HARNESS_EDGE_SECRET, userId), id: 'req-futures-router-harness' }),
  );
}
