import { z } from 'zod';

export const STATUS_PAGE_ERROR_CODES = [
  'status.component_cap_unset',
  'status.component_cap_reached',
  'status.component_unknown',
  'status.reading_in_future',
  'status.reading_conflict',
  'status.page_revision_stale',
  'status.category_unknown',
] as const;
export type StatusPageErrorCode = (typeof STATUS_PAGE_ERROR_CODES)[number];

export const STATUS_READING_STATES = ['operational', 'degraded', 'partial_outage', 'major_outage', 'maintenance'] as const;
export type StatusReadingState = (typeof STATUS_READING_STATES)[number];

export const STATUS_COMPONENT_ID = /^[a-z][a-z0-9-]{1,39}$/;
export const STATUS_COMPONENTS_MAX = 100;
export const STATUS_STALENESS_SECONDS_MAX = 7 * 86_400;
export const STATUS_UPTIME_DAYS_MAX = 90;
export const STATUS_PAGE_REASON_MAX = 500;

const text = (max: number) => z.string().trim().min(1).max(max);
const instant = z.string().datetime({ offset: true });

export const statusComponentIdSchema = z.string().regex(STATUS_COMPONENT_ID);

export const statusComponentDefinitionSchema = z
  .object({
    id: statusComponentIdSchema,
    name: text(80),
    group: text(80).nullable(),
    source: text(80).nullable(),
  })
  .strict();
export type StatusComponentDefinition = z.infer<typeof statusComponentDefinitionSchema>;

export const NOTICE_CATEGORY_ID = /^[a-z][a-z0-9-]{1,39}$/;
export const NOTICE_CATEGORIES_MAX = 20;
export const noticeCategorySchema = z.object({ id: z.string().regex(NOTICE_CATEGORY_ID), name: text(60) }).strict();
export type NoticeCategory = z.infer<typeof noticeCategorySchema>;

const ownerValue = (max: number) => z.number().int().min(1).max(max).nullable();

export const statusPageConfigureInputSchema = z
  .object({
    components: z.array(statusComponentDefinitionSchema).max(STATUS_COMPONENTS_MAX).optional(),
    componentCap: ownerValue(STATUS_COMPONENTS_MAX).optional(),
    stalenessSeconds: ownerValue(STATUS_STALENESS_SECONDS_MAX).optional(),
    uptimeDays: ownerValue(STATUS_UPTIME_DAYS_MAX).optional(),
    challengeBits: ownerValue(32).optional(),
    subscribeRatePerHour: ownerValue(1000).optional(),
    noticeCategories: z.array(noticeCategorySchema).min(1).max(NOTICE_CATEGORIES_MAX).nullable().optional(),
    expectedRevision: z.number().int().min(0).max(2_147_483_646),
    reason: text(STATUS_PAGE_REASON_MAX),
  })
  .strict()
  .refine((input) => new Set((input.components ?? []).map((c) => c.id)).size === (input.components ?? []).length, {
    message: 'status.component_duplicate',
  })
  .refine((input) => new Set((input.noticeCategories ?? []).map((c) => c.id)).size === (input.noticeCategories ?? []).length, {
    message: 'status.category_duplicate',
  });
export type StatusPageConfigureInput = z.infer<typeof statusPageConfigureInputSchema>;

export const statusReadingInputSchema = z
  .object({
    componentId: statusComponentIdSchema,
    state: z.enum(STATUS_READING_STATES),
    observedAt: instant,
    source: text(80),
  })
  .strict();
export type StatusReadingInput = z.infer<typeof statusReadingInputSchema>;

export function statusPageConfigureKey(expectedRevision: number): string {
  return `status.page:r${expectedRevision}`;
}
