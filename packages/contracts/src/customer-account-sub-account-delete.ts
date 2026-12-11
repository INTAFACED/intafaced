import { z } from 'zod';

export const deleteResult = z.object({ deleted: z.literal(true), changed: z.boolean() });
