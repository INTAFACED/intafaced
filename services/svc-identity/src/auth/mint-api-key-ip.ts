import type { Queryable } from '@intafaced/db';
import type { ApiKeyRevokedBy } from '@intafaced/contracts/api-keys';

export type ApiKeyMinter = {
  createApiKey(input: {
    userId: string;
    name: string;
    scopes: string[];
    grantorScopes: readonly string[];
    grantorKid?: string | null;
    domainWhitelist?: string[];
    expiresAt?: Date;
    mode?: 'live' | 'sandbox';
    replacesKeyId?: string;
    executor?: Queryable;
  }): Promise<{ id: string; key: string; prefix: string; mode: 'live' | 'sandbox' }>;
  revokeApiKey(userId: string, keyId: string, cause?: ApiKeyRevokedBy, executor?: Queryable): Promise<boolean>;
};
