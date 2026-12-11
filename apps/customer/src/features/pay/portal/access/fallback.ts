import type { MemberRole, MerchantRecord } from '../schemas';
import { ROLE_CAPABILITIES, type Capability } from './capabilities';

export type Derived = {
  source: 'owner-record' | 'team-member';
  merchantId: string;
  role: MemberRole;
  status: MerchantRecord['status'] | 'active';
  kybStatus: MerchantRecord['kybStatus'] | null;
  mode: MerchantRecord['mode'] | null;
  capabilities: ReadonlySet<Capability>;
};

export function ownerFromRecord(record: MerchantRecord | null, sessionUserId: string | null): Derived | null {
  if (!record || !sessionUserId || record.userId !== sessionUserId) return null;
  return {
    source: 'owner-record',
    merchantId: record.id,
    role: 'owner',
    status: record.status,
    kybStatus: record.kybStatus,
    mode: record.mode,
    capabilities: ROLE_CAPABILITIES.owner,
  };
}

export function memberFromTeam(
  team: { merchantId: string; userId: string; role: MemberRole },
  sessionUserId: string | null,
): Derived | null {
  if (!sessionUserId || team.userId !== sessionUserId || team.role === 'owner') return null;
  return {
    source: 'team-member',
    merchantId: team.merchantId,
    role: team.role,
    status: 'active',
    kybStatus: null,
    mode: null,
    capabilities: ROLE_CAPABILITIES[team.role],
  };
}
