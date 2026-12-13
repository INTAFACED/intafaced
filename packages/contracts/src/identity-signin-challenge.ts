import { z } from 'zod';
import { statusChallengeMet } from './status-subscriptions.js';

export const signInChallengeSchema = z.object({
  token: z.string().min(1).max(512),
  bits: z.number().int().min(1).max(32),
  expiresAt: z.string().datetime({ offset: true }),
});
export type SignInChallenge = z.infer<typeof signInChallengeSchema>;

export const signInChallengeProofSchema = z.object({ token: z.string().min(1).max(512), nonce: z.string().min(1).max(64) }).strict();
export type SignInChallengeProof = z.infer<typeof signInChallengeProofSchema>;

export const signInChallengeText = (token: string, nonce: string): string => `signin:${token}:${nonce}`;

export const signInChallengeMet = (digest: Uint8Array, bits: number): boolean => statusChallengeMet(digest, bits);
