import type { ReputationSnapshot } from './reputation.js';

export type MerchantStatus = 'applied' | 'approved' | 'rejected' | 'suspended' | 'withdrawn';

export type TransitionActor = 'self' | 'operator';

export interface MerchantTransition {
  readonly to: MerchantStatus;
  readonly by: TransitionActor;
  readonly description: string;
}

const TRANSITIONS: Readonly<Record<MerchantStatus, readonly MerchantTransition[]>> = Object.freeze({
  applied: [
    { to: 'approved', by: 'operator', description: 'Application accepted.' },
    { to: 'rejected', by: 'operator', description: 'Application refused.' },
    { to: 'withdrawn', by: 'self', description: 'Applicant withdrew before a decision.' },
  ],
  approved: [
    { to: 'suspended', by: 'operator', description: 'Standing revoked pending review.' },
    { to: 'withdrawn', by: 'self', description: 'Merchant left the programme.' },
  ],
  /**
   * Suspended is reversible ON PURPOSE. A suspension that could only end in
   * expulsion would make operators reluctant to use it, and the alternative to
   * a reversible suspension is not a careful decision — it is no suspension at
   * all while somebody investigates.
   */
  suspended: [
    { to: 'approved', by: 'operator', description: 'Reinstated after review.' },
    { to: 'rejected', by: 'operator', description: 'Removed from the programme.' },
    { to: 'withdrawn', by: 'self', description: 'Merchant left while suspended.' },
  ],
  rejected: [],
  withdrawn: [],
});

export interface EligibilityPolicy {
  readonly minTradesTotal: number;
  readonly minCompletionRate: number;
  readonly maxDisputesLost: number;
}

export const DEFAULT_ELIGIBILITY: EligibilityPolicy = Object.freeze({
  minTradesTotal: 10,
  minCompletionRate: 0.95,
  maxDisputesLost: 0,
});

export type EligibilityVerdict = { readonly eligible: true } | { readonly eligible: false; readonly reason: string };

export function checkEligibility(snapshot: ReputationSnapshot, policy: EligibilityPolicy = DEFAULT_ELIGIBILITY): EligibilityVerdict {
  if (snapshot.tradesTotal < policy.minTradesTotal) {
    const short = policy.minTradesTotal - snapshot.tradesTotal;
    return {
      eligible: false,
      reason: `The programme needs ${policy.minTradesTotal} escrowed trades; this account has ${snapshot.tradesTotal}. ${short} more to go.`,
    };
  }
  if (snapshot.disputesLost > policy.maxDisputesLost) {
    return {
      eligible: false,
      reason: `The programme allows at most ${policy.maxDisputesLost} lost dispute(s); this account has ${snapshot.disputesLost}.`,
    };
  }
  if (snapshot.completionRate < policy.minCompletionRate) {
    const need = (policy.minCompletionRate * 100).toFixed(2);
    const have = (snapshot.completionRate * 100).toFixed(2);
    return { eligible: false, reason: `The programme needs a ${need}% completion rate; this account is at ${have}%.` };
  }
  return { eligible: true };
}

export type TransitionVerdict = { readonly allowed: true } | { readonly allowed: false; readonly reason: string };

export function canTransition(from: MerchantStatus, to: MerchantStatus, by: TransitionActor): TransitionVerdict {
  const legal = TRANSITIONS[from];
  if (legal.length === 0) {
    return { allowed: false, reason: `A ${from} application is final. Re-entry is a new application.` };
  }
  const edge = legal.find((t) => t.to === to);
  if (!edge) {
    const options = legal.map((t) => t.to).join(', ');
    return { allowed: false, reason: `Cannot go from ${from} to ${to}. Legal next: ${options}.` };
  }
  if (edge.by !== by) {
    return { allowed: false, reason: `Only ${edge.by} may move a merchant from ${from} to ${to}.` };
  }
  return { allowed: true };
}

export function isActiveMerchant(status: MerchantStatus): boolean {
  return status === 'approved';
}

export function programmeVouch(status: MerchantStatus | null | undefined, programmeWired: boolean): boolean | null {
  if (!programmeWired) return null;
  return isActiveMerchant(status ?? 'withdrawn');
}

export interface ReputationPublicDoor {
  readonly tradesTotal: number;
  readonly completed: number;
  readonly cancelled: number;
  readonly disputed: number;
  readonly disputesLost: number;
  readonly totalReleaseSecs: number;
  readonly releaseSamples: number;
  readonly completionRate: number;
  readonly avgReleaseSecs: number;
  readonly badges: string[];
  readonly merchant: boolean | null;
}

export function reputationOnPublicDoor(snapshot: ReputationSnapshot, merchant: boolean | null): ReputationPublicDoor {
  return {
    tradesTotal: snapshot.tradesTotal,
    completed: snapshot.completed,
    cancelled: snapshot.cancelled,
    disputed: snapshot.disputed,
    disputesLost: snapshot.disputesLost,
    totalReleaseSecs: snapshot.totalReleaseSecs,
    releaseSamples: snapshot.releaseSamples,
    completionRate: snapshot.completionRate,
    avgReleaseSecs: snapshot.avgReleaseSecs,
    badges: [...snapshot.badges],
    merchant,
  };
}

export function describeReputationSnapshot(snapshot: ReputationSnapshot): string {
  const badges = snapshot.badges.length === 0 ? 'none' : snapshot.badges.join(',');
  return `${snapshot.tradesTotal} escrowed trades at ${(snapshot.completionRate * 100).toFixed(2)}% completion, derived badges: ${badges}`;
}

export function mayGrantProgrammePrivileges(
  snapshot: ReputationSnapshot,
  policy: EligibilityPolicy = DEFAULT_ELIGIBILITY,
): EligibilityVerdict {
  return checkEligibility(snapshot, policy);
}

export function mayRestoreProgrammePrivileges(
  snapshot: ReputationSnapshot,
  policy: EligibilityPolicy = DEFAULT_ELIGIBILITY,
): EligibilityVerdict {
  return mayGrantProgrammePrivileges(snapshot, policy);
}

export function standingBrokenByDisputeLaw(
  status: MerchantStatus,
  snapshot: ReputationSnapshot,
  policy: EligibilityPolicy = DEFAULT_ELIGIBILITY,
): { readonly broken: true; readonly reason: string } | { readonly broken: false } {
  if (status !== 'approved') return { broken: false };
  const verdict = checkEligibility(snapshot, policy);
  if (verdict.eligible) return { broken: false };
  return { broken: true, reason: verdict.reason };
}
