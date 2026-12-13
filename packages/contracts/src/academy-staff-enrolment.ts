import { z } from 'zod';
import { ACADEMY_CURRICULUM_PATHS } from './academy-catalogue.js';

const isoInstant = z.string().datetime({ offset: true });
const account = z.string().guid();
const course = z.enum(ACADEMY_CURRICULUM_PATHS);
const reasonAsTyped = z.string().max(500);
const requestKey = z.string().trim().min(1).max(200);
const tagName = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9-]{0,39}$/);

export const ACADEMY_ENROLMENT_BYPASSES = ['unpublished', 'hidden', 'window_not_started', 'window_ended', 'full'] as const;
export const ACADEMY_BULK_ROW_CODES = [
  'academy.address_invalid',
  'academy.learner_not_found',
  'academy.duplicate_address',
  'academy.prerequisite_unmet',
] as const;

export const academyStaffEnrolmentEventSchema = z.object({
  key: z.string(),
  path: z.string(),
  userId: account,
  source: z.enum(['staff', 'bulk']),
  bypassed: z.array(z.enum(ACADEMY_ENROLMENT_BYPASSES)),
  reason: z.string(),
  actorId: account,
  at: isoInstant,
});
export type AcademyStaffEnrolmentEvent = z.infer<typeof academyStaffEnrolmentEventSchema>;

export const academyStaffEnrolInputSchema = z.object({ path: course, userId: account, reason: reasonAsTyped }).strict();
export const academyStaffEnrolSchema = z.object({
  outcome: z.enum(['enrolled', 'already_enrolled']),
  event: academyStaffEnrolmentEventSchema.nullable(),
});

export const academyStaffEnrolmentsInputSchema = z.object({ path: course.optional(), userId: account.optional() }).strict();
export const academyStaffEnrolmentsSchema = z.array(academyStaffEnrolmentEventSchema);

export const academyBulkEnrolInputSchema = z
  .object({
    path: course,
    rows: z
      .array(z.object({ address: z.string().max(320), userId: account.nullable() }).strict())
      .min(1)
      .max(1000),
    reason: reasonAsTyped,
  })
  .strict();
export const academyBulkEnrolSchema = z.object({
  key: z.string(),
  path: z.string(),
  rows: z.array(
    z.object({
      address: z.string(),
      outcome: z.enum(['enrolled', 'already_enrolled', 'refused']),
      code: z.enum(ACADEMY_BULK_ROW_CODES).nullable(),
      userId: account.nullable(),
    }),
  ),
  replayed: z.boolean(),
  mail: z.literal('none'),
  at: isoInstant,
});
export type AcademyBulkEnrol = z.infer<typeof academyBulkEnrolSchema>;

export const academyInviteToCourseInputSchema = z.object({ path: course, address: z.string().max(320), reason: reasonAsTyped }).strict();
export const academyCourseInvitationSchema = z.object({
  key: z.string(),
  path: z.string(),
  addressMask: z.string(),
  reason: z.string(),
  invitedBy: account,
  at: isoInstant,
  mail: z.literal('vendor.email'),
});
export type AcademyCourseInvitation = z.infer<typeof academyCourseInvitationSchema>;
export const academyInviteToCourseSchema = academyCourseInvitationSchema.extend({ replayed: z.boolean() });
export const academyCourseInvitationsInputSchema = z.object({ path: course.optional() }).strict();
export const academyCourseInvitationsSchema = z.array(academyCourseInvitationSchema);

export const academyCourseEmailsInputSchema = z.object({ slug: course }).strict();
export const academySetCourseEmailsInputSchema = z.object({ slug: course, on: z.boolean() }).strict();
export const academyCourseEmailsSchema = z.object({ path: z.string(), on: z.boolean() });

export const ACADEMY_BULK_EMAIL_RECIPIENT_STATES = ['not_sent', 'sent', 'skipped_opted_out', 'skipped_inactive'] as const;
export const academyBulkEmailSchema = z.object({
  id: z.string().guid(),
  key: z.string(),
  path: z.string(),
  subject: z.string(),
  inactiveDays: z.number().int().positive(),
  state: z.enum(['refused', 'sent']),
  refusal: z.literal('vendor.email').nullable(),
  actorId: account,
  at: isoInstant,
  counts: z.object({
    not_sent: z.number().int().nonnegative(),
    sent: z.number().int().nonnegative(),
    skipped_opted_out: z.number().int().nonnegative(),
    skipped_inactive: z.number().int().nonnegative(),
  }),
});
export type AcademyBulkEmail = z.infer<typeof academyBulkEmailSchema>;
export const academyBulkEmailDetailSchema = academyBulkEmailSchema.extend({
  recipients: z.array(z.object({ userId: account, state: z.enum(ACADEMY_BULK_EMAIL_RECIPIENT_STATES) })),
});
export type AcademyBulkEmailDetail = z.infer<typeof academyBulkEmailDetailSchema>;

export const academySendBulkEmailInputSchema = z
  .object({ path: course, subject: z.string().max(200), body: z.string().max(20_000), key: requestKey })
  .strict();
export const academySendBulkEmailSchema = academyBulkEmailDetailSchema.extend({ replayed: z.boolean() });
export const academyBulkEmailsInputSchema = z.object({ path: course.optional() }).strict();
export const academyBulkEmailsSchema = z.array(academyBulkEmailSchema);
export const academyBulkEmailInputSchema = z.object({ id: z.string().guid() }).strict();

export const ACADEMY_REPORT_TASK_STATES = ['queued', 'running', 'done', 'failed'] as const;
export const academyReportTaskSchema = z.object({
  id: z.string().guid(),
  key: z.string(),
  kind: z.literal('learners'),
  tag: z.string().nullable(),
  requestedBy: account,
  state: z.enum(ACADEMY_REPORT_TASK_STATES),
  rows: z.number().int().nonnegative().nullable(),
  sha256: z.string().nullable(),
  failure: z.string().nullable(),
  requestedAt: isoInstant,
  finishedAt: isoInstant.nullable(),
  expiresAt: isoInstant.nullable(),
  expired: z.boolean(),
});
export type AcademyReportTask = z.infer<typeof academyReportTaskSchema>;

export const academyRequestLearnerExportInputSchema = z.object({ tag: tagName.nullable(), key: requestKey }).strict();
export const academyRequestLearnerExportSchema = academyReportTaskSchema.extend({ replayed: z.boolean() });
export const academyReportTasksSchema = z.array(academyReportTaskSchema);
export const academyReportFileInputSchema = z.object({ id: z.string().guid() }).strict();
export const academyReportFileSchema = academyReportTaskSchema.extend({ csv: z.string() });
export type AcademyReportFile = z.infer<typeof academyReportFileSchema>;
