export const DEFAULT_MAX_REFERRAL_DEPTH = 5;

export type ReferralErrorCode =
  | 'referral.self'
  | 'referral.cycle'
  | 'referral.depth'
  | 'referral.already_set'
  | 'referral.unknown_referrer'
  | 'referral.invalid'
  | 'referral.attach_window_unset'
  | 'referral.attach_window_closed'
  | 'referral.code_length_unset'
  | 'referral.code_exhausted'
  | 'referral.rebind_not_needed'
  | 'referral.rebind_open'
  | 'referral.rebind_not_found'
  | 'referral.rebind_not_open'
  | 'referral.rebind_stale'
  | 'referral.rebind_interested'
  | 'referral.lapse_period_unset';

export class ReferralError extends Error {
  constructor(
    message: string,
    readonly code: ReferralErrorCode,
  ) {
    super(message);
    this.name = 'ReferralError';
  }
}

export interface ReferralEdge {
  userId: string;
  referrerId: string;
  attributedAt: Date;
}

export function wouldCreateCycle(parent: ReadonlyMap<string, string>, userId: string, referrerId: string): boolean {
  let cur: string | undefined = referrerId;
  const seen = new Set<string>();
  while (cur) {
    if (cur === userId) return true;
    if (seen.has(cur)) return true;
    seen.add(cur);
    cur = parent.get(cur);
  }
  return false;
}

export function chainHasCycle(parent: ReadonlyMap<string, string>, start: string): boolean {
  let cur: string | undefined = parent.get(start);
  const seen = new Set<string>([start]);
  while (cur) {
    if (seen.has(cur)) return true;
    seen.add(cur);
    cur = parent.get(cur);
  }
  return false;
}

export function chainDepth(parent: ReadonlyMap<string, string>, userId: string): number {
  let depth = 0;
  let cur: string | undefined = parent.get(userId);
  const seen = new Set<string>();
  while (cur) {
    depth += 1;
    if (seen.has(cur)) throw new ReferralError('Referral graph contains a cycle', 'referral.cycle');
    seen.add(cur);
    cur = parent.get(cur);
  }
  return depth;
}

export function ancestors(parent: ReadonlyMap<string, string>, userId: string, maxDepth: number = DEFAULT_MAX_REFERRAL_DEPTH): string[] {
  const out: string[] = [];
  let cur: string | undefined = parent.get(userId);
  const seen = new Set<string>();
  while (cur && out.length < maxDepth) {
    if (seen.has(cur)) throw new ReferralError('Referral graph contains a cycle', 'referral.cycle');
    seen.add(cur);
    out.push(cur);
    cur = parent.get(cur);
  }
  return out;
}
