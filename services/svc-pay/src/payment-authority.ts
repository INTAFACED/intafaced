import type { Queryable } from '@intafaced/db';
import { createHash } from 'node:crypto';
import type { Principal } from '@intafaced/auth';
import type { IdentityOperationIntent } from '@intafaced/contracts';
import type { Sql } from 'postgres';
export interface OwnerIdentityAuthorityPort {
  resolve(
    tx: Queryable,
    operation: Extract<IdentityOperationIntent['operation'], { service: 'svc-pay' }>,
    authority: IdentityOperationIntent['authority'],
  ): Promise<IdentityOperationIntent['authority']>;
  validate(tx: Sql, authority: IdentityOperationIntent['authority']): Promise<void>;
}
export function credentialAuthority(principal: Principal): IdentityOperationIntent['authority'] {
  return {
    kind: 'credential',
    subject: {
      userId: principal.userId,
      credential: principal.kid ? { kind: 'api_key', apiKeyId: principal.kid } : { kind: 'session', sessionId: principal.sid },
      ...(principal.sub_account ? { subAccountId: principal.sub_account } : {}),
    },
  };
}
export function restPaymentCreationId(userId: string, key: string, keyEnv: 'live' | 'sandbox' = 'live'): string {
  const parts =
    keyEnv === 'sandbox'
      ? ['svc-pay', 'rest.payment.create', 'sandbox', userId.toLowerCase(), key]
      : ['svc-pay', 'rest.payment.create', userId.toLowerCase(), key];
  const hex = createHash('sha256').update(JSON.stringify(parts)).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
