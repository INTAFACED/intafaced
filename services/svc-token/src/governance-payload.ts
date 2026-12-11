import { createHash } from 'node:crypto';
import { TOKEN_GOVERNANCE_ROLES } from '@intafaced/contracts/token-procedures';

export const GOVERNANCE_ROLES = TOKEN_GOVERNANCE_ROLES;

export const GOVERNANCE_SETTINGS_ACTION = 'token.governance.settings.set';
export const GOVERNANCE_ROLE_ACTION = 'token.governance.role.set';

export function governanceSettingsPayload(input: {
  votingDelayMs: string | null;
  votingPeriodMs: string | null;
  expectedRevision: number;
}): Record<string, string> {
  return {
    votingDelayMs: input.votingDelayMs ?? '',
    votingPeriodMs: input.votingPeriodMs ?? '',
    expectedRevision: String(input.expectedRevision),
  };
}

export function governanceRolePayload(input: { userId: string; role: string | null; expectedRevision: number }): Record<string, string> {
  return { userId: input.userId, role: input.role ?? '', expectedRevision: String(input.expectedRevision) };
}

export const GOVERNANCE_ROLE_STEP_UP_SCOPE = 'token.step_up.governance.setRole' as const;

export const governanceRoleStepUpFields = governanceRolePayload;

export function governanceRoleStepUpRequestId(input: { userId: string; expectedRevision: number }): string {
  return `gov.role:${input.expectedRevision}:${createHash('sha256').update(input.userId).digest('hex').slice(0, 32)}`;
}
