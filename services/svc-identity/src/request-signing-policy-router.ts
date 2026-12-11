import { router } from '@intafaced/contracts/trpc';
import { requestSigningPolicySchema } from '@intafaced/contracts/api-keys';
import { requestSigningPolicy } from './auth/api-key-request-sign.js';
import { IDENTITY_REQUEST_SIGNING_POLICY } from '@intafaced/contracts/identity-request-signing-policy-procedures';
import { mountRecord } from '@intafaced/contracts/procedure-mount';
import { codedRefusal } from './record-refusal.js';

export function createRequestSigningPolicyRouter(windowSeconds: number | null) {
  const policy = requestSigningPolicySchema.parse(requestSigningPolicy(windowSeconds));
  return router({
    requestSigningPolicy: mountRecord(IDENTITY_REQUEST_SIGNING_POLICY, () => policy, codedRefusal),
  });
}
