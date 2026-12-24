import { z } from 'zod';
import type { ServiceName } from './service-keys.js';
import { deskLayoutSchema } from './desk-layouts-preferences.js';

export const SUPPORT_DESK_LAYOUTS_PATH = '/internal/desk-layouts/:userId' as const;
export const SUPPORT_CHARTS_READERS: readonly ServiceName[] = ['svc-support'];

export const supportDeskLayoutsReadSchema = z
  .object({
    userId: z.string().guid(),
    layouts: z.array(deskLayoutSchema),
    active: z.string().nullable(),
  })
  .strict();
export type SupportDeskLayoutsRead = z.infer<typeof supportDeskLayoutsReadSchema>;
