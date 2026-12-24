import { describe, expect, it } from 'vitest';
import { apiKeyProductAllowed } from './api-key-product.js';
import { rotateApiKey } from './rotate-api-key.js';
import type { ApiKeyMinter } from './mint-api-key-ip.js';

const ORG = '11111111-1111-4111-8111-111111111111';

type Row = { id: string; user_id: string; revoked: boolean; product_scopes: string[]; org_id: string | null };

function harness(old: { product_scopes: string[] | null; org_id: string | null; scopes?: string[] }) {
  const asked: string[][] = [];
  const rows = new Map<string, Row>();
  const minter: ApiKeyMinter = {
    async createApiKey(input) {
      asked.push(input.scopes);
      rows.set('new', { id: 'new', user_id: input.userId, revoked: false, product_scopes: [], org_id: null });
      return { id: 'new', key: 'ifk_live_secret', prefix: 'ifk_live', mode: 'live' };
    },
    async revokeApiKey(_u, keyId) {
      const row = rows.get(keyId);
      if (row) row.revoked = true;
      return true;
    },
  };
  const sql = (async (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = strings.join('?').replace(/\s+/g, ' ').trim();
    if (/^SELECT .* FROM api_keys/i.test(text)) {
      return [
        {
          id: 'old',
          name: 'desk',
          scopes: old.scopes ?? ['trade:read'],
          domain_whitelist: [],
          expires_at: null,
          mode: 'live',
          ip_allowlist: [],
          account_id: null,
          require_signature: false,
          require_non_empty_ip_allowlist: false,
          kind: 'personal',
          product_scopes: old.product_scopes,
          org_id: old.org_id,
        },
      ];
    }
    const m = /^UPDATE api_keys SET product_scopes = \?, org_id = \? WHERE id = \? AND user_id = \?/i.exec(text);
    if (m) {
      const row = rows.get(String(values[2]));
      if (row && row.user_id === values[3]) {
        row.product_scopes = [...(values[0] as string[])];
        row.org_id = (values[1] as string | null) ?? null;
      }
    }
    return Object.assign([], { count: 1 });
  }) as Parameters<typeof rotateApiKey>[1];
  return { asked, rows, minter, sql };
}

describe('rotateApiKey keeps the product list and the organization (#10102)', () => {
  it('a product-restricted organization key is replaced by one restricted the same way, in the same organization', async () => {
    const { rows, minter, sql } = harness({ product_scopes: ['trade'], org_id: ORG });
    const out = await rotateApiKey(minter, sql, { userId: 'u', keyId: 'old', grantorScopes: ['trade:read'] });
    const replacement = rows.get(out.id)!;
    expect(replacement.revoked).toBe(false);
    expect(replacement.product_scopes).toEqual(['trade']);
    expect(apiKeyProductAllowed(replacement.product_scopes, 'pay')).toBe(false);
    expect(apiKeyProductAllowed(replacement.product_scopes, 'trade')).toBe(true);
    expect(replacement.org_id).toBe(ORG);
  });

  it('a permission whose feature is gone stays behind, and nothing is added', async () => {
    const { asked, minter, sql } = harness({ product_scopes: null, org_id: null, scopes: ['academy:read', 'trade:read'] });
    await rotateApiKey(minter, sql, { userId: 'u', keyId: 'old', grantorScopes: ['trade:read', 'trade:write'] });
    expect(asked).toEqual([['trade:read']]);
  });
});
