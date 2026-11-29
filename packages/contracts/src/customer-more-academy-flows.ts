/**
 * What the customer app's `features/more/academy-flows.ts` reads from the services, held once here so the app parses each
 * answer with contracts' schema (moved by tooling/codemod/hand-schemas/run.mjs). Browser-safe: zod and contracts only.
 */
import { z } from 'zod';

export const isoDate = z.string().datetime({ offset: true });
export const ref = z.string().min(1);
export const enrolmentRow = z.object({ userId: z.string().guid(), pathSlug: ref, enrolledAt: isoDate });
