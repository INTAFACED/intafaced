const ORG_ROLES = ['admin', 'trader', 'auditor', 'risk-manager'] as const;
export type OrgRole = (typeof ORG_ROLES)[number];

export class OrgError extends Error {
  constructor(
    message: string,
    readonly code:
      | 'org.id_required'
      | 'org.member_id_required'
      | 'org.actor_id_required'
      | 'org.role_required'
      | 'org.role_invalid'
      | 'org.not_found'
      | 'org.member_not_found'
      | 'org.membership_denied'
      | 'org.not_admin',
  ) {
    super(message);
    this.name = 'OrgError';
  }
}

/** External: Postgres `uuid` values match any letter case. */
function canonicalId(value: string): string {
  return value.trim().toLowerCase();
}

export function requireOrgId(value: string | null | undefined): string {
  if (value === null || value === undefined) {
    throw new OrgError('orgId is required', 'org.id_required');
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new OrgError('orgId is required', 'org.id_required');
  }
  return canonicalId(value);
}

export function requireMemberId(value: string | null | undefined): string {
  if (value === null || value === undefined) {
    throw new OrgError('memberId is required', 'org.member_id_required');
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new OrgError('memberId is required', 'org.member_id_required');
  }
  return canonicalId(value);
}

export function requireActorId(value: string | null | undefined): string {
  if (value === null || value === undefined) {
    throw new OrgError('actor userId is required', 'org.actor_id_required');
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new OrgError('actor userId is required', 'org.actor_id_required');
  }
  return canonicalId(value);
}

export function requireOrgRole(value: string | null | undefined): OrgRole {
  if (value === null || value === undefined) {
    throw new OrgError('org role is required', 'org.role_required');
  }
  if (typeof value !== 'string' || value.trim() === '') {
    throw new OrgError('org role is required', 'org.role_required');
  }
  const role = value.trim();
  if (role === 'admin' || role === 'trader' || role === 'auditor' || role === 'risk-manager') {
    return role;
  }
  throw new OrgError('org role is invalid', 'org.role_invalid');
}
