/**
 * What the customer app's `features/more/AcademyProgrammeOverview.tsx` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const badge = z.object({
  userId: z.string().guid(),
  isAmbassador: z.boolean(),
  status: z.enum(['active', 'frozen']).nullable(),
});
