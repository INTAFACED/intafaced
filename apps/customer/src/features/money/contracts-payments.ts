import { z } from 'zod';

const regionNoticeSchema = z.object({
  region: z.string(),
  blocked: z.boolean(),
  code: z.string().nullable(),
  restriction: z.string().nullable(),
  blockedBy: z.string().nullable(),
  wording: z.string().nullable(),
});
export type RegionNotice = z.infer<typeof regionNoticeSchema>;
