import type { ApiResult } from '../../../../shared/api';
import type { Resource } from '../../../../shared/resource';
import { isNotLive } from '../refusal';
import type { MemberRole, MerchantRecord } from '../schemas';
import type { Capability, Need } from './capabilities';
import { memberFromTeam, ownerFromRecord } from './fallback';
import type { Membership, MyAccess } from './schemas';

type Failed = Extract<ApiResult<unknown>, { ok: false }>;
type TeamMe = { merchantId: string; userId: string; role: MemberRole };

export type Access =
  | { status: 'loading' }
  | { status: 'none' }
  | { status: 'failed'; failure: Failed }
  | {
      status: 'ready';
      source: 'my-access' | 'owner-record' | 'team-member';
      merchantId: string;
      role: MemberRole;
      accountStatus: Membership['status'];
      kybStatus: Membership['kybStatus'] | null;
      mode: Membership['mode'] | null;
      sessionInteractive: boolean | null;
      displayName: string | null;
      legalName: string | null;
      pricingVisibility: 'full' | 'fee_only' | null;
      capabilities: ReadonlySet<Capability>;
    };
export type Ready = Extract<Access, { status: 'ready' }>;

export type AccessInputs = {
  sessionUserId: string | null;
  myAccess: Resource<MyAccess>;
  merchant: Resource<MerchantRecord | null>;
  team: Resource<TeamMe>;
};

const toReady = (m: Membership): Ready => ({
  status: 'ready',
  source: 'my-access',
  merchantId: m.merchantId,
  role: m.role,
  accountStatus: m.status,
  kybStatus: m.kybStatus,
  mode: m.mode,
  sessionInteractive: m.sessionInteractive,
  displayName: m.displayName,
  legalName: m.legalName,
  pricingVisibility: m.pricingVisibility,
  capabilities: new Set((Object.entries(m.capabilities) as [Capability, boolean][]).filter(([, on]) => on).map(([key]) => key)),
});

export function resolveAccess({ sessionUserId, myAccess, merchant, team }: AccessInputs): Access {
  if (myAccess.status === 'ready') {
    const first = myAccess.data.memberships[0];
    return first ? toReady(first) : { status: 'none' };
  }
  const noPermission = myAccess.status === 'failed' && myAccess.failure.reason === 'forbidden' && !isNotLive(myAccess.failure);
  if (myAccess.status === 'failed' && !noPermission && !isNotLive(myAccess.failure)) return { status: 'failed', failure: myAccess.failure };
  if (myAccess.status === 'loading' || merchant.status === 'loading') return { status: 'loading' };
  if (noPermission && myAccess.status === 'failed') return settleWithoutPermission(myAccess.failure, merchant, team, sessionUserId);
  const owner = merchant.status === 'ready' ? ownerFromRecord(merchant.data, sessionUserId) : null;
  if (owner) return fromDerived(owner);
  if (merchant.status === 'failed' && team.status !== 'ready') return { status: 'failed', failure: merchant.failure };
  if (team.status === 'loading') return { status: 'loading' };
  const member = team.status === 'ready' ? memberFromTeam(team.data, sessionUserId) : null;
  if (member) return fromDerived(member);
  if (merchant.status === 'failed') return { status: 'failed', failure: merchant.failure };
  if (team.status === 'failed' && !isNotAMember(team.failure)) return { status: 'failed', failure: team.failure };
  return { status: 'none' };
}

function settleWithoutPermission(
  refusal: Failed,
  merchant: Resource<MerchantRecord | null>,
  team: Resource<TeamMe>,
  sessionUserId: string | null,
): Access {
  if (team.status === 'loading') return { status: 'loading' };
  const hasRecord = merchant.status === 'ready' && merchant.data !== null;
  const hasSeat = team.status === 'ready' && memberFromTeam(team.data, sessionUserId) !== null;
  if (hasRecord || hasSeat) return { status: 'failed', failure: refusal };
  const unreadable = (r: Resource<unknown>) => r.status === 'failed' && r.failure.reason !== 'forbidden' && !isNotAMember(r.failure);
  if (merchant.status === 'failed' && unreadable(merchant)) return { status: 'failed', failure: merchant.failure };
  if (team.status === 'failed' && unreadable(team)) return { status: 'failed', failure: team.failure };
  return { status: 'none' };
}

const NOT_A_MEMBER = new Set(['pay.merchant_ops_not_merchant', 'pay.team_member_not_found']);
function isNotAMember(failure: Failed): boolean {
  return (failure.code !== undefined && NOT_A_MEMBER.has(failure.code)) || isNotLive(failure);
}

function fromDerived(d: NonNullable<ReturnType<typeof ownerFromRecord>>): Ready {
  return {
    status: 'ready',
    source: d.source,
    merchantId: d.merchantId,
    role: d.role,
    accountStatus: d.status,
    kybStatus: d.kybStatus,
    mode: d.mode,
    sessionInteractive: null,
    displayName: null,
    legalName: null,
    pricingVisibility: null,
    capabilities: d.capabilities,
  };
}

export function allows(access: Access, need: Need): boolean {
  if (access.status !== 'ready') return false;
  return need === 'owner' ? access.role === 'owner' : access.capabilities.has(need);
}

export function canOwnerWrite(access: Access): boolean {
  return access.status === 'ready' && access.role === 'owner' && access.accountStatus === 'active' && access.sessionInteractive !== false;
}
