/**
 * AFFILIATE / IB REFERRAL TREE — Slice A (TRK-ops.affiliates).
 *
 * Attribution edges only: who introduced whom. NO commission rates, NO fee
 * accrual, NO ledger payouts (Slice B/C Class M).
 *
 * Law:
 *   · self-referral refused
 *   · cycles refused (A→B→…→A)
 *   · depth capped (DEFAULT_MAX_REFERRAL_DEPTH) so multi-tier payout later has a bound
 *   · one parent per user (re-attribute refused once set — audit integrity)
 */

/** Product default multi-tier depth (referrer chain length). */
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
  /** When the edge was written (audit). */
  attributedAt: Date;
}

/**
 * Pure graph helpers — no I/O.
 *
 * `parent` map: userId → referrerId
 */
export function wouldCreateCycle(parent: ReadonlyMap<string, string>, userId: string, referrerId: string): boolean {
  // Walk from referrer upward; if we hit userId, attaching userId→referrer closes a cycle.
  let cur: string | undefined = referrerId;
  const seen = new Set<string>();
  while (cur) {
    if (cur === userId) return true;
    if (seen.has(cur)) return true; // corrupt graph
    seen.add(cur);
    cur = parent.get(cur);
  }
  return false;
}

/**
 * Post-insert / integrity: true if the upward chain from `start` revisits a node.
 * Used after a durable edge write so concurrent races cannot leave a cycle committed.
 */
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

/** How many hops from user to root (0 if no parent). */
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

/** Ancestors of user, nearest parent first, up to maxDepth entries. */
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
