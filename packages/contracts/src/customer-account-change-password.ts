import { z } from 'zod';

export const changedSchema = z.object({ ok: z.literal(true) });
