import { z } from 'zod';

export const walletChallengeSchema = z.object({ flowId: z.string().guid(), message: z.string().min(1), expiresAt: z.string() });
