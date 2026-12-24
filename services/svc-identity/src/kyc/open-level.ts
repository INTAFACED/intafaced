import type { KycTier } from '@intafaced/config';

/**
 * What an account may do where every account is let in at one level: the beta with TEST money (`betaShortcuts().openLevel`).
 * What is on record about the person stays as it is, and nobody loses a higher level.
 */
export function openedLevel(recorded: KycTier, openLevel: 'full' | null): KycTier {
  return openLevel === null || recorded === 'institutional' ? recorded : openLevel;
}
