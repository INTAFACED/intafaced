/**
 * What the customer app's `features/session/browser-wallet.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

/** The message a wallet signs to link it or to sign in with it (svc-identity, EIP-4361). */
export const walletChallengeSchema = z.object({ flowId: z.string().guid(), message: z.string().min(1), expiresAt: z.string() });
