import { apiKeyOwnershipSchema } from '@intafaced/contracts/identity';
import { identityCallHeaders, type EdgeS2s } from './s2s.js';

export class ApiKeyRevokedError extends Error {
  constructor(
    message: string,
    readonly code: 'auth.api_key_revoked' | 'auth.api_key_denied',
  ) {
    super(message);
    this.name = 'ApiKeyRevokedError';
  }
}

export class ApiKeyOwnershipUnavailableError extends ApiKeyRevokedError {
  constructor() {
    super('API key not found', 'auth.api_key_denied');
    this.name = 'ApiKeyOwnershipUnavailableError';
  }
}

export function optionalApiKeyRevoked(body: unknown): boolean | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const rec = body as Record<string, unknown>;
  const raw = rec.revoked;
  if (typeof raw !== 'boolean') return undefined;
  return raw;
}

export function optionalApiKeyRevokedFromExchange(body: unknown): boolean | undefined {
  if (!body || typeof body !== 'object') return undefined;
  const envelope = body as {
    result?: { data?: { json?: unknown; revoked?: unknown } };
    revoked?: unknown;
  };
  const data = envelope.result?.data?.json ?? envelope.result?.data ?? body;
  return optionalApiKeyRevoked(data);
}

export function apiKeyIsRevoked(revoked: boolean | null | undefined): boolean {
  return revoked === true;
}

export function assertApiKeyNotRevoked(revoked: boolean | null | undefined): void {
  if (apiKeyIsRevoked(revoked)) {
    throw new ApiKeyRevokedError('API key is revoked', 'auth.api_key_revoked');
  }
}

export interface LoadApiKeyOwnershipOptions {
  readonly identityUrl: string;
  readonly apiKeyId: string;
  readonly userId: string;
  readonly identityOwnershipSecret: string;
  readonly s2s?: EdgeS2s | undefined;
  readonly fetch?: typeof globalThis.fetch;
}

export async function assertIdentityApiKeyLive(options: LoadApiKeyOwnershipOptions): Promise<unknown> {
  const id = typeof options.apiKeyId === 'string' ? options.apiKeyId.trim() : '';
  if (!id) {
    throw new ApiKeyRevokedError('API key not found', 'auth.api_key_denied');
  }
  const base = options.identityUrl.replace(/\/+$/, '');
  const fetchFn = options.fetch ?? globalThis.fetch;
  const target = `${base}/internal/api-keys/${encodeURIComponent(id)}`;
  const headers = identityCallHeaders(options.identityOwnershipSecret, options.s2s, { method: 'GET', target, body: '', contentType: '' });
  let response: Response;
  try {
    response = await fetchFn(target, {
      method: 'GET',
      headers,
      signal: AbortSignal.timeout(5_000),
    });
  } catch {
    throw new ApiKeyOwnershipUnavailableError();
  }
  if (response.status === 404) {
    throw new ApiKeyRevokedError('API key not found', 'auth.api_key_denied');
  }
  if (!response.ok) {
    if (response.status >= 500 || response.status === 408 || response.status === 429) throw new ApiKeyOwnershipUnavailableError();
    throw new ApiKeyRevokedError('API key not found', 'auth.api_key_denied');
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new ApiKeyOwnershipUnavailableError();
  }
  const parsed = apiKeyOwnershipSchema.safeParse(body);
  if (!parsed.success) {
    throw new ApiKeyRevokedError('API key not found', 'auth.api_key_denied');
  }
  if (parsed.data.id !== id || parsed.data.userId !== options.userId) {
    throw new ApiKeyRevokedError('API key not found', 'auth.api_key_denied');
  }
  assertApiKeyNotRevoked(parsed.data.revoked);
  return body;
}
