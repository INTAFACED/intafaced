import { z } from 'zod';

const domain = z
  .string()
  .min(3)
  .max(253)
  .regex(/^[a-z0-9][a-z0-9-]*(\.[a-z0-9-]+)+$/, 'a lower-case domain name');

export const officialChannelListSchema = z
  .object({
    test: z.boolean().default(false),
    domains: z.array(domain).min(1).max(50),
    senders: z.array(z.string().email().max(320)).max(50).default([]),
    channels: z
      .array(z.object({ label: z.string().min(1).max(80), url: z.string().url().max(500) }).strict())
      .max(20)
      .default([]),
  })
  .strict();
export type OfficialChannelList = z.infer<typeof officialChannelListSchema>;

export const officialChannelsAnswerSchema = z.discriminatedUnion('published', [
  z.object({ published: z.literal(false) }),
  officialChannelListSchema.extend({ published: z.literal(true) }),
]);
