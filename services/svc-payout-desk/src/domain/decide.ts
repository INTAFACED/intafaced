import type { NoteCode } from '@intafaced/payout-desk-contract';

/**
 * The one place that says what a payout is and whether we may send it. It looks only at what was signed and at what the chain shows
 * now, never at what we said before. So a new block, a reorganisation and a restart are the same thing to it, and there is nothing to
 * undo or repair.
 *
 * A payout counts as paid only when two things say so: its entry on the chain, and the contract itself. Two depths: blocks that are `counted` are enough to say "paid". Blocks that are `final` are needed before anything is over, any
 * reference is free, or money may be paid again, because until then a signature we took for dead could still be used.
 */

export type PayoutState = 'draft' | 'awaiting_approval' | 'approved' | 'sending' | 'seen' | 'paid' | 'expired' | 'withdrawn' | 'closed';

export interface Clock {
  /** The time of the newest block. */
  readonly now: bigint;
  /** The newest block that is deep enough to say "paid". */
  readonly counted: bigint;
  /** The newest block that nothing can replace any more. */
  readonly final: bigint;
}

export interface Facts {
  readonly withdrawn: boolean;
  /** The end of the newest version's approval. Null when approval was never asked for it. */
  readonly validBefore: bigint | null;
  /** The latest end of any version that approval was ever asked for. */
  readonly lastEnd: bigint | null;
  /** In a final block with this time the contract itself said that nothing was paid. What ended before it is dead for good. */
  readonly clearUntil: bigint | null;
  /** The contract says paid, and we have not found the payment yet: we are still `looking`, or it was `nowhere` and we look again. */
  readonly missing: 'looking' | 'nowhere' | null;
  /**
   * What the chain shows. `version` is null when the firm's wallet paid another list under this payout's number. `vouched`: the block at which
   * the contract itself said that it has paid; null as long as it has not. `disputed`: it said that it has not paid.
   */
  readonly landing: {
    readonly version: number | null;
    readonly block: bigint;
    readonly vouched: bigint | null;
    readonly disputed: boolean;
    /** We have said "paid" for exactly this block. */
    readonly told: boolean;
  } | null;
  /** Everybody has signed the newest version. `out`: a transaction of ours with it may still land. */
  readonly job: { readonly refusal: NoteCode | null; readonly out: boolean; readonly void: boolean } | null;
  /** Every reference of the newest version belongs to this payout. */
  readonly ownReferences: boolean;
  /** For a payout to people who came back from another one: whether that one is paid in a final block. Null for every other payout. */
  readonly firstIsFinal: boolean | null;
}

export interface Decided {
  readonly state: PayoutState;
  readonly waitingFor: NoteCode | null;
  /** Nothing can change this any more. */
  readonly final: boolean;
  /** Whether we may send it, now or again. Asked before every single broadcast. */
  readonly wanted: boolean;
}

export function decide(p: Facts, clock: Clock): Decided {
  const { landing, job } = p;
  const is = (
    state: PayoutState,
    {
      waitingFor = null,
      final = false,
      wanted = false,
    }: { waitingFor?: NoteCode | null | undefined; final?: boolean | undefined; wanted?: boolean | undefined } = {},
  ): Decided => ({
    state,
    waitingFor,
    final,
    wanted,
  });
  const vouched = landing?.vouched ?? null;
  const final = landing !== null && vouched !== null && landing.block <= clock.final && vouched <= clock.final;
  if (landing !== null && landing.version !== null) {
    if (landing.disputed) return is('seen', { waitingFor: 'contract_says_not_paid' });
    // Once said it stays, as long as its block is there. Which block is old enough can go back when others are replaced, and that is no news
    // about this payout.
    const counts = landing.told || (vouched !== null && (landing.block <= clock.counted || final));
    return is(counts ? 'paid' : 'seen', { waitingFor: null, final });
  }
  // The contract pays a number once, so none of our lists can be paid under it any more.
  if (final) return is('closed', { waitingFor: 'used_for_another_list', final: true });

  const dead = (end: bigint) => p.clearUntil !== null && end <= p.clearUntil;
  const lost = p.missing === null ? null : p.missing === 'nowhere' ? 'paid_and_not_found' : 'already_paid_out';
  if (p.withdrawn)
    return p.lastEnd === null || dead(p.lastEnd) ? is('closed', { waitingFor: null, final: true }) : is('withdrawn', { waitingFor: lost });
  if (p.validBefore === null) return is('draft', { waitingFor: lost });
  // "Nothing was moved" is said of the whole payout, so every approval that was ever given has to be over, not only the newest one.
  const over = dead(p.validBefore);
  if (over && p.lastEnd !== null && dead(p.lastEnd) && lost === null) return is('expired');

  let why: NoteCode | null = null;
  if (landing !== null) why = 'other_list_not_final';
  else if (lost !== null) why = lost;
  else if (over) why = 'earlier_approval_open';
  else if (clock.now >= p.validBefore) why = 'time_is_over';
  else if (!p.ownReferences) why = 'reference_taken';
  else if (p.firstIsFinal === false) why = 'first_payout_not_final';
  if (job === null || job.void) return is('awaiting_approval', { waitingFor: why ?? (job && 'approvals_start_again') });
  return is(job.out ? 'sending' : 'approved', { waitingFor: why ?? (job.out ? null : job.refusal), final: false, wanted: why === null });
}
