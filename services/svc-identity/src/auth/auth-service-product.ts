import type { Queryable } from '@intafaced/db';
import { AsyncLocalStorage } from 'node:async_hooks';
import { AuthError, type AuthService } from './auth-service.js';
import { apiKeyProductAllowed } from './api-key-product.js';
import { hashToken } from './passwords.js';

export const requestProductAls = new AsyncLocalStorage<string | undefined>();

export function installApiKeyProductExchange(auth: AuthService, sql: Queryable): void {
  const orig = auth.exchangeApiKey.bind(auth);
  auth.exchangeApiKey = async (key: string, requestOrigin?: string | null) => {
    const rows = await sql<Array<{ product_scopes: string[] | null }>>`
      SELECT product_scopes FROM api_keys
      WHERE key_hash = ${hashToken(key)} AND revoked = false
    `;
    const row = rows[0];
    if (row && !apiKeyProductAllowed(row.product_scopes ?? [], requestProductAls.getStore())) {
      throw new AuthError('API key is not allowed for this product', 'auth.domain_not_allowed');
    }
    return orig(key, requestOrigin);
  };
}
