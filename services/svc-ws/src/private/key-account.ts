import type { IncomingMessage } from 'node:http';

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

export function optionalAccountIdFromBody(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const rec = body as Record<string, unknown>;
  return optionalAccountId(rec.accountId ?? rec.account_id);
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

export function requestAccountIdFromUpgrade(req: IncomingMessage): string | undefined {
  const raw = req.headers['x-account-id'] ?? req.headers['account-id'];
  const value = Array.isArray(raw) ? raw[0] : raw;
  return optionalAccountId(value);
}
