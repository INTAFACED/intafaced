/**
 * What `features/more/more-action-journal.ts` keeps in this browser (never a service's answer), apart from its calls (moved by
 * tooling/codemod/hand-schemas/run.mjs).
 */
import { z } from 'zod';

export const pending = z.object({ id: z.string().min(1), title: z.string(), reference: z.string().optional() }).strict();
