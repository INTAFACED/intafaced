export class KeyAccountError extends Error {
  constructor(
    message: string,
    readonly code: 'auth.account_required' | 'auth.account_mismatch',
  ) {
    super(message);
    this.name = 'KeyAccountError';
  }
}

function optionalAccountId(value: unknown): string | undefined {
  if (value === null || value === undefined) return undefined;
  if (typeof value !== 'string') return undefined;
  const id = value.trim();
  return id.length > 0 ? id : undefined;
}

function optionalAccountIdFromBody(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const rec = body as Record<string, unknown>;
  return optionalAccountId(rec.accountId ?? rec.account_id);
}

export function optionalAccountIdFromExchange(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const envelope = body as {
    result?: { data?: { json?: unknown; accountId?: unknown; account_id?: unknown } };
    accountId?: unknown;
    account_id?: unknown;
  };
  const data = envelope.result?.data?.json ?? envelope.result?.data ?? body;
  return optionalAccountIdFromBody(data);
}

export function requestAccountId(headers: Record<string, string | string[] | undefined>): string | undefined {
  const raw = headers['x-account-id'] ?? headers['X-Account-Id'] ?? headers['account-id'] ?? headers.accountId;
  const value = Array.isArray(raw) ? raw[0] : raw;
  return optionalAccountId(value);
}

function apiKeyAccountAllowed(boundAccountId: string | null | undefined, presentedAccountId: string | null | undefined): boolean {
  const bound = typeof boundAccountId === 'string' ? boundAccountId.trim() : '';
  const presented = typeof presentedAccountId === 'string' ? presentedAccountId.trim() : '';
  if (!bound || !presented) return false;
  return bound === presented;
}

export function assertApiKeyAccount(boundAccountId: string | null | undefined, presentedAccountId: string | null | undefined): void {
  const bound = optionalAccountId(boundAccountId ?? undefined);
  const presented = optionalAccountId(presentedAccountId ?? undefined);
  if (!bound) return;
  if (!presented) {
    throw new KeyAccountError('accountId is required', 'auth.account_required');
  }
  if (!apiKeyAccountAllowed(bound, presented)) {
    throw new KeyAccountError('API key is not bound to this account', 'auth.account_mismatch');
  }
}

const SUB_ACCOUNT_KEY_ROUTES: ReadonlyArray<{ readonly method: string; readonly path: string }> = [
  { method: 'GET', path: '/api/v1/account/balance' },
];

export function subAccountKeyRouteAllowed(request: { method: string; path: string } | undefined): boolean {
  if (!request) return false;
  const path = request.path.split('?')[0] ?? '';
  const method = request.method.toUpperCase();
  return SUB_ACCOUNT_KEY_ROUTES.some((route) => route.method === method && route.path === path);
}
