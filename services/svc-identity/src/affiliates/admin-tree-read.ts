import { ancestors, chainDepth, DEFAULT_MAX_REFERRAL_DEPTH, ReferralError } from './referral-tree.js';

export type AffiliateTreeBoard = {
  readonly edges: number;
  readonly referrers: number;
  readonly maxDepth: number;
  readonly frozenCount: number;
  readonly maxDepthCap: number;
};

export type AffiliateNodeStatus = {
  readonly userId: string;
  readonly referrerId: string | null;
  readonly depth: number;
  readonly ancestors: readonly string[];
  readonly directDownline: readonly string[];
  readonly directDownlineCount: number;
  readonly frozen: boolean;
  readonly attributedAt: string | null;
};

export type AffiliatePayoutRefuseCode =
  | 'affiliate.payout.rates_unset'
  | 'affiliate.payout.class_m'
  | 'affiliate.payout.rate_unpublished'
  | 'affiliate.payout.depth_exceeded'
  | 'affiliate.payout.self_referral'
  | 'affiliate.payout.beneficiary_frozen'
  | 'affiliate.payout.beneficiary_cannot_receive'
  | 'affiliate.payout.mixed_asset'
  | 'affiliate.payout.mixed_source_module'
  | 'affiliate.payout.fee_mismatch'
  | 'affiliate.payout.commission_mismatch'
  | 'affiliate.payout.plan_unbalanced'
  | 'affiliate.payout.nothing_accrued'
  | 'affiliate.payout.ledger_unwired'
  | 'affiliate.payout.freeze_unwired'
  | 'affiliate.payout.idempotency_conflict'
  | 'affiliate.payout.outcome_unknown'
  | 'affiliate.payout.invalid';

export class AffiliatePayoutRefuseError extends Error {
  constructor(
    message: string,
    readonly code: AffiliatePayoutRefuseCode,
    readonly residual: string,
  ) {
    super(message);
    this.name = 'AffiliatePayoutRefuseError';
  }
}

export const AFFILIATE_PAYOUT_RESIDUAL =
  'DIRECTION §8 fee-share / IB tier rates are owner-only — payout refuse-closed until published (mechanism is wired; the rate is not ours to choose)';

function countFrozenTreeParticipants(parent: ReadonlyMap<string, string>, frozenIds?: ReadonlySet<string> | null): number {
  if (!frozenIds || frozenIds.size === 0 || parent.size === 0) return 0;
  const participants = new Set<string>();
  for (const [userId, referrerId] of parent.entries()) {
    participants.add(userId);
    participants.add(referrerId);
  }
  let n = 0;
  for (const id of frozenIds) {
    if (participants.has(id)) n += 1;
  }
  return n;
}

export function buildAffiliateTreeBoard(input: {
  readonly parent: ReadonlyMap<string, string>;
  readonly frozenIds?: ReadonlySet<string>;
  readonly maxDepthCap?: number;
}): AffiliateTreeBoard {
  const maxDepthCap = input.maxDepthCap ?? DEFAULT_MAX_REFERRAL_DEPTH;
  const referrers = new Set(input.parent.values());
  let maxDepth = 0;
  for (const userId of input.parent.keys()) {
    const d = chainDepth(input.parent, userId);
    if (d > maxDepth) maxDepth = d;
  }
  return {
    edges: input.parent.size,
    referrers: referrers.size,
    maxDepth,
    frozenCount: countFrozenTreeParticipants(input.parent, input.frozenIds),
    maxDepthCap,
  };
}

export function affiliateTreeStatusLine(board: AffiliateTreeBoard): string {
  return `edges=${board.edges} referrers=${board.referrers} maxDepth=${board.maxDepth} frozen=${board.frozenCount} cap=${board.maxDepthCap}`;
}

function directDownlineOf(parent: ReadonlyMap<string, string>, referrerId: string): readonly string[] {
  const id = referrerId.trim();
  if (!id) return [];
  const out: string[] = [];
  for (const [userId, r] of parent.entries()) {
    if (r === id) out.push(userId);
  }
  return out.sort();
}

export function buildAffiliateNodeStatus(input: {
  readonly userId: string;
  readonly parent: ReadonlyMap<string, string>;
  readonly attributedAt?: ReadonlyMap<string, Date> | null;
  readonly frozenIds?: ReadonlySet<string>;
  readonly maxDepth?: number;
}): AffiliateNodeStatus {
  const userId = input.userId.trim();
  if (!userId) {
    throw new ReferralError('userId is required', 'referral.invalid');
  }
  const maxDepth = input.maxDepth ?? DEFAULT_MAX_REFERRAL_DEPTH;
  const referrerId = input.parent.get(userId) ?? null;
  const depth = chainDepth(input.parent, userId);
  const chain = ancestors(input.parent, userId, maxDepth);
  const directDownline = directDownlineOf(input.parent, userId);
  const at = input.attributedAt?.get(userId);
  return {
    userId,
    referrerId,
    depth,
    ancestors: chain,
    directDownline,
    directDownlineCount: directDownline.length,
    frozen: input.frozenIds?.has(userId) ?? false,
    attributedAt: at ? at.toISOString() : null,
  };
}

export type AffiliateTreeMember = {
  readonly userId: string;
  readonly referrerId: string;
  readonly depth: number;
  readonly frozen: boolean;
  readonly attributedAt: string | null;
};

export type AffiliateMemberListBoard = {
  readonly total: number;
  readonly frozenInList: number;
  readonly maxDepthInList: number;
  readonly rootId: string | null;
};

export function listAffiliateTreeMembers(input: {
  readonly parent: ReadonlyMap<string, string>;
  readonly attributedAt?: ReadonlyMap<string, Date> | null;
  readonly frozenIds?: ReadonlySet<string>;
  readonly rootId?: string | null;
  readonly maxDepth?: number;
}): readonly AffiliateTreeMember[] {
  const maxDepth = input.maxDepth ?? DEFAULT_MAX_REFERRAL_DEPTH;
  const rootId = input.rootId?.trim() || null;

  const out: AffiliateTreeMember[] = [];
  for (const [userId, referrerId] of input.parent.entries()) {
    if (rootId) {
      const chain = ancestors(input.parent, userId, maxDepth);
      if (!chain.includes(rootId)) continue;
    }
    const at = input.attributedAt?.get(userId);
    out.push({
      userId,
      referrerId,
      depth: chainDepth(input.parent, userId),
      frozen: input.frozenIds?.has(userId) ?? false,
      attributedAt: at ? at.toISOString() : null,
    });
  }

  return out.sort((a, b) => a.depth - b.depth || a.userId.localeCompare(b.userId));
}

export function buildAffiliateMemberListBoard(
  members: readonly AffiliateTreeMember[],
  rootId: string | null = null,
): AffiliateMemberListBoard {
  let maxDepthInList = 0;
  let frozenInList = 0;
  for (const m of members) {
    if (m.depth > maxDepthInList) maxDepthInList = m.depth;
    if (m.frozen) frozenInList += 1;
  }
  return {
    total: members.length,
    frozenInList,
    maxDepthInList,
    rootId: rootId?.trim() || null,
  };
}

export function affiliateMemberListStatusLine(board: AffiliateMemberListBoard): string {
  const root = board.rootId ?? '-';
  return `total=${board.total} frozen=${board.frozenInList} maxDepth=${board.maxDepthInList} root=${root}`;
}

export function affiliateFreezeHonestyLine(input: {
  readonly beneficiaryId: string;
  readonly frozenIds: ReadonlySet<string>;
  readonly action: 'freeze' | 'unfreeze';
}): string {
  const id = input.beneficiaryId.trim();
  const isFrozen = id.length > 0 && input.frozenIds.has(id);
  const expected = input.action === 'freeze';
  const ok = id.length > 0 && isFrozen === expected ? '1' : '0';
  return `action=${input.action} id=${id || '-'} frozen=${isFrozen ? '1' : '0'} ok=${ok}`;
}
