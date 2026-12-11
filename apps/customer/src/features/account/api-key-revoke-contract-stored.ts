import { z } from 'zod';

export const uuid = z.string().guid();
const timestamp = z.string().refine((value) => {
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
});
export const originalSchema = z
  .object({
    kind: z.literal('api-key-revoke'),
    owner: uuid,
    keyId: uuid,
    originalId: uuid,
    createdAt: timestamp,
  })
  .strict();
