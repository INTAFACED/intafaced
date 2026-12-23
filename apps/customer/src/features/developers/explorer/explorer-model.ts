export const EXPLORER_HEADER = 'x-api-explorer';
const SANDBOX_KEY_PREFIX = 'ifc_test_';

export type ExplorerRoute = { id: 'balance'; method: 'GET'; path: string };

export const EXPLORER_ROUTES: readonly ExplorerRoute[] = [{ id: 'balance', method: 'GET', path: '/api/v1/account/balance' }];

export const isSandboxKey = (key: string) => key.trim().startsWith(SANDBOX_KEY_PREFIX);

export function curlOf(route: ExplorerRoute, base: string): string {
  return [`curl -X ${route.method} '${base}${route.path}'`, `  -H "Authorization: Bearer $INTAFACED_API_KEY"`].join(' \\\n');
}

export function codeOfAnswer(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { code?: unknown; error?: { code?: unknown; data?: { intafacedCode?: unknown; code?: unknown } } };
  for (const c of [b.code, b.error?.data?.intafacedCode, b.error?.code, b.error?.data?.code]) {
    if (typeof c === 'string' && /^[a-z_]+\.[a-z0-9_.]+$/.test(c)) return c;
  }
  return null;
}
