import { z } from 'zod';

export const marginModesSchema = z.object({
  modes: z.array(z.object({ mode: z.string(), offered: z.boolean(), code: z.string().nullable(), reason: z.string().nullable() })),
});
export type MarginModes = z.infer<typeof marginModesSchema>;
