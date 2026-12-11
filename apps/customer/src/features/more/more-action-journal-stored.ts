import { z } from 'zod';

export const pending = z.object({ id: z.string().min(1), title: z.string(), reference: z.string().optional() }).strict();
