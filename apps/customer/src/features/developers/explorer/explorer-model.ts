export const EXPLORER_HEADER = 'x-api-explorer';
const SANDBOX_KEY_PREFIX = 'ifc_test_';

export type ExplorerRoute = {
  id: 'balance' | 'payments' | 'payment-create';
  method: 'GET' | 'POST';
  path: string;
  merchant: boolean;
  body?: (merchantId: string) => Record<string, unknown>;
};

export const EXPLORER_ROUTES: readonly ExplorerRoute[] = [
  { id: 'balance', method: 'GET', path: '/api/v1/account/balance', merchant: false },
  { id: 'payments', method: 'GET', path: '/api/pay/v1/payments?merchantId={merchantId}&limit=10', merchant: true },
  {
    id: 'payment-create',
    method: 'POST',
    path: '/api/pay/v1/payments',
    merchant: true,
    body: (merchantId) => ({
      merchantId,
      amount: '10',
      assetId: 'USD',
      method: 'card',
      railAdapter: 'card-sandbox',
      instrument: { kind: 'card', token: '' },
    }),
  },
];

export const isSandboxKey = (key: string) => key.trim().startsWith(SANDBOX_KEY_PREFIX);

export function pathOf(route: ExplorerRoute, merchantId: string): string {
  return route.path.replace('{merchantId}', encodeURIComponent(merchantId));
}

export function curlOf(route: ExplorerRoute, base: string, merchantId: string, body: string | null): string {
  const lines = [`curl -X ${route.method} '${base}${pathOf(route, merchantId)}'`, `  -H "Authorization: Bearer $INTAFACED_API_KEY"`];
  if (body !== null) {
    lines.push(`  -H 'Content-Type: application/json'`, `  -H 'Idempotency-Key: <a business key for this payment>'`);
    lines.push(`  -d '${body.replace(/'/g, "'\\''")}'`);
  }
  return lines.join(' \\\n');
}

export function codeOfAnswer(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { code?: unknown; error?: { code?: unknown; data?: { intafacedCode?: unknown; code?: unknown } } };
  for (const c of [b.code, b.error?.data?.intafacedCode, b.error?.code, b.error?.data?.code]) {
    if (typeof c === 'string' && /^[a-z_]+\.[a-z0-9_.]+$/.test(c)) return c;
  }
  return null;
}
