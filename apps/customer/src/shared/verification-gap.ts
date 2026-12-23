import { KYC_LADDER_LEVELS, kycLadderLevelSchema, type KycLadderLevel } from '@intafaced/contracts/identity-kyc-levels';
import { tokenClaims } from './token-claims';

/** `trading`: cleared for trading only, which Account shows as "Basic, trading" and no other gate takes for Basic. */
export type HeldLevel = KycLadderLevel | 'trading';
export type VerificationGap = { needs: Exclude<KycLadderLevel, 'none'>; held: HeldLevel | null };

const SENTENCE = /^Verification tier "([^"]*)" (?:is )?required\b/;
export const isGateSentence = (message: string | undefined): boolean => SENTENCE.test(message ?? '');

const rank = (level: HeldLevel) => (level === 'trading' ? 0 : KYC_LADDER_LEVELS.indexOf(level));

function heldIn(token: string | undefined): HeldLevel | null {
  const claims = tokenClaims(token);
  const tier = kycLadderLevelSchema.safeParse(claims?.tier);
  if (!tier.success) return null;
  return tier.data === 'none' && claims?.trd === true ? 'trading' : tier.data;
}

/** What a gate asked for and what the token it judged holds. A held level that already reaches the asked one is left out. */
export function verificationGap(refusal: { requiredTier?: KycLadderLevel; message?: string }, token?: string): VerificationGap | undefined {
  const needs = kycLadderLevelSchema.safeParse(refusal.requiredTier ?? SENTENCE.exec(refusal.message ?? '')?.[1]);
  if (!needs.success || needs.data === 'none') return undefined;
  const held = heldIn(token);
  return { needs: needs.data, held: held !== null && rank(held) >= rank(needs.data) ? null : held };
}
