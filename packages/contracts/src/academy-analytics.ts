import { z } from 'zod';
import { ACADEMY_LEARNER_TAG_PATTERN } from './academy-learner-desk.js';

const isoInstant = z.string().datetime({ offset: true });
const utcDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const tag = z.string().trim().regex(ACADEMY_LEARNER_TAG_PATTERN);

export const academyLearnerSummariesInputSchema = z
  .object({
    tag: tag.optional(),
    after: z.string().guid().optional(),
  })
  .strict();
export type AcademyLearnerSummariesInput = z.infer<typeof academyLearnerSummariesInputSchema>;

export const academyLearnerSummarySchema = z.object({
  userId: z.string().guid(),
  enrolments: z.number().int().min(0),
  itemsCompleted: z.number().int().min(0),
  lastActiveAt: isoInstant.nullable(),
  tags: z.array(z.string()),
});
export type AcademyLearnerSummary = z.infer<typeof academyLearnerSummarySchema>;

export const academyLearnerSummariesSchema = z.object({
  tag: z.string().nullable(),
  pageSize: z.number().int().positive(),
  rows: z.array(academyLearnerSummarySchema),
  next: z.string().guid().nullable(),
});
export type AcademyLearnerSummaries = z.infer<typeof academyLearnerSummariesSchema>;

export const academyMetricCellSchema = z.object({
  value: z.number().int().min(0).nullable(),
  reason: z.enum(['metric_not_recorded']).nullable(),
});
export const academyOpsMetricsSchema = z.object({
  from: utcDay,
  to: utcDay,
  recordingSince: utcDay,
  days: z.array(
    z.object({
      date: utcDay,
      lessonsRead: academyMetricCellSchema,
      completions: academyMetricCellSchema,
      grants: academyMetricCellSchema,
    }),
  ),
});
export type AcademyOpsMetrics = z.infer<typeof academyOpsMetricsSchema>;

export const ACADEMY_REPORT_CENTRE_KINDS = ['learners'] as const;
export const ACADEMY_REPORT_CENTRE_STATES = ['queued', 'running', 'done', 'aborted', 'failed'] as const;

export const academyReportCentreTaskSchema = z.object({
  id: z.string().guid(),
  n: z.number().int().positive(),
  kind: z.enum(ACADEMY_REPORT_CENTRE_KINDS),
  tag: z.string().nullable(),
  state: z.enum(ACADEMY_REPORT_CENTRE_STATES),
  requestedBy: z.string().guid(),
  requestedAt: isoInstant,
  startedAt: isoInstant.nullable(),
  finishedAt: isoInstant.nullable(),
  expiresAt: isoInstant.nullable(),
  expired: z.boolean(),
  rows: z.number().int().min(0).nullable(),
  sha256: z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .nullable(),
  failure: z.string().nullable(),
});
export type AcademyReportCentreTask = z.infer<typeof academyReportCentreTaskSchema>;

export const academyReportCentreTasksSchema = z.object({
  pageSize: z.number().int().positive(),
  tasks: z.array(academyReportCentreTaskSchema),
  nextN: z.number().int().positive(),
});
export type AcademyReportCentreTasks = z.infer<typeof academyReportCentreTasksSchema>;

export const academyRequestReportInputSchema = z
  .object({
    kind: z.enum(ACADEMY_REPORT_CENTRE_KINDS),
    tag: tag.nullable(),
    n: z.number().int().positive(),
  })
  .strict();
export type AcademyRequestReportInput = z.infer<typeof academyRequestReportInputSchema>;

export const academyReportTaskInputSchema = z.object({ taskId: z.string().guid() }).strict();
export type AcademyReportTaskInput = z.infer<typeof academyReportTaskInputSchema>;

export const academyReportCentreFileSchema = academyReportCentreTaskSchema.extend({ csv: z.string() });
export type AcademyReportCentreFile = z.infer<typeof academyReportCentreFileSchema>;

export const academyReportDeletedSchema = z.object({ taskId: z.string().guid(), deleted: z.literal(true) });
export type AcademyReportDeleted = z.infer<typeof academyReportDeletedSchema>;
