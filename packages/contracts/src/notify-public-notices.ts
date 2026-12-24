import { z } from 'zod';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const NOTIFY_CHANGELOG_AREA_IDS = [
  'trading',
  'market_data',
  'account',
  'wallet',
  'payments',
  'webhooks',
  'websocket',
  'fix',
  'authentication',
] as const;

const changelogSchema = z.object({
  area: z.enum(NOTIFY_CHANGELOG_AREA_IDS),
  breaking: z.boolean(),
  endpoints: z.array(z.string()),
  scopes: z.array(z.string()),
  addedOn: day.nullable(),
  releaseOn: day.nullable(),
  before: z.string().nullable(),
  after: z.string().nullable(),
  migrationNote: z.string().nullable(),
  retired: z.array(z.string()),
});

export const notifyNoticeEntrySchema = z.object({
  id: z.string().guid(),
  kind: z.enum(['announcement', 'maintenance', 'incident', 'changelog', 'fee_change']),
  title: z.string(),
  body: z.string(),
  status: z.enum(['draft', 'published']),
  publishedAt: z.string().nullable(),
  startsAt: z.string().nullable(),
  endsAt: z.string().nullable(),
  version: z.number().int(),
  changelog: changelogSchema.nullable(),
  category: z.object({ id: z.string(), name: z.string() }).nullable().optional(),
  language: z.string().optional(),
});
