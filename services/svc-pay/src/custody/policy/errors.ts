import type { TRPCError } from '@intafaced/contracts/trpc';
import { mapPayDomainError, PayDomainError } from '../../namespaces/trpc-domain-error.js';

const KIND = {
  'custody_policy.draft_invalid': 'BAD_REQUEST',
  'custody_policy.no_draft': 'NOT_FOUND',
  'custody_policy.draft_differs': 'CONFLICT',
  'custody_policy.version_not_found': 'NOT_FOUND',
  'custody_policy.unset': 'PRECONDITION_FAILED',
} as const satisfies Record<string, TRPCError['code']>;

export type CustodyPolicyErrorCode = keyof typeof KIND;

export class CustodyPolicyError extends PayDomainError<CustodyPolicyErrorCode> {
  constructor(
    code: CustodyPolicyErrorCode,
    message: string,
    readonly problems?: readonly { readonly ruleId: string | null; readonly problem: string }[],
  ) {
    super(code, message);
  }
}

export const custodyPolicyToTrpcError = mapPayDomainError(CustodyPolicyError, KIND, (error) => {
  const detail = error.problems?.length ? ` (${error.problems.map((p) => `${p.ruleId ?? '-'}: ${p.problem}`).join('; ')})` : '';
  return `${error.code}: ${error.message}${detail}`;
});
