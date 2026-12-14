import { z } from 'zod';
import { ACADEMY_CURRICULUM_KINDS, ACADEMY_CURRICULUM_PATHS } from './academy-catalogue.js';

const isoInstant = z.string().datetime({ offset: true });
const account = z.string().guid();
const reasonAsTyped = z.string().max(500);
const requestKey = z.string().trim().min(1).max(200);

export const ACADEMY_LEARNER_TAG_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const tagName = z.string().trim().regex(ACADEMY_LEARNER_TAG_PATTERN);

export const ACADEMY_ACCESS_GRANT_SOURCES = ['free', 'purchase', 'staff', 'bundle', 'membership'] as const;
export const ACADEMY_ACCESS_GRANT_STATES = ['granted', 'expired', 'revoked'] as const;
export const ACADEMY_ACCESS_GRANT_EVENTS = ['granted', 'expired', 'revoked', 'reinstated'] as const;

export const academyLearnerGrantSchema = z.object({
  id: z.string().guid().nullable(),
  pathSlug: z.enum(ACADEMY_CURRICULUM_PATHS),
  source: z.enum(ACADEMY_ACCESS_GRANT_SOURCES),
  reason: z.string().nullable(),
  startsAt: isoInstant,
  expiresAt: isoInstant.nullable(),
  state: z.enum(ACADEMY_ACCESS_GRANT_STATES),
  events: z.array(
    z.object({
      n: z.number().int().positive(),
      kind: z.enum(ACADEMY_ACCESS_GRANT_EVENTS),
      reason: z.string().nullable(),
      actorId: account.nullable(),
      expiresAt: isoInstant.nullable(),
      at: isoInstant,
    }),
  ),
});
export type AcademyLearnerGrant = z.infer<typeof academyLearnerGrantSchema>;

export const ACADEMY_LEARNER_AUDIT_KINDS = [
  'note_added',
  'tag_added',
  'tag_removed',
  'marked_complete',
  'quiz_attempt_voided',
  'extension_granted',
  'grant_granted',
  'grant_expired',
  'grant_reinstated',
] as const;

export const academyLearnerPageSchema = z.object({
  userId: account,
  canChange: z.boolean(),
  enrolments: z.array(z.object({ pathSlug: z.enum(ACADEMY_CURRICULUM_PATHS), enrolledAt: isoInstant, leftAt: isoInstant.nullable() })),
  access: z.array(academyLearnerGrantSchema),
  notes: z.array(z.object({ n: z.number().int().positive(), body: z.string().min(1), authorId: account, at: isoInstant })),
  tags: z.array(z.object({ tag: z.string().min(1), addedBy: account, addedAt: isoInstant })),
  audit: z.array(
    z.object({
      kind: z.enum(ACADEMY_LEARNER_AUDIT_KINDS),
      at: isoInstant,
      actorId: account.nullable(),
      reason: z.string().nullable(),
      detail: z.string(),
    }),
  ),
});
export type AcademyLearnerPage = z.infer<typeof academyLearnerPageSchema>;

export const academyLearnerInputSchema = z.object({ userId: account }).strict();

export const academyLearnerProgressSchema = z.object({
  userId: account,
  canChange: z.boolean(),
  courses: z.array(
    z.object({
      pathSlug: z.enum(ACADEMY_CURRICULUM_PATHS),
      items: z.array(
        z.object({
          slug: z.string().min(1),
          title: z.string().min(1),
          kind: z.enum(ACADEMY_CURRICULUM_KINDS),
          status: z.enum(['completed', 'not_started', 'undone']),
          completedAt: isoInstant.nullable(),
          history: z.array(z.object({ event: z.enum(['completed', 'undone']), at: isoInstant })),
          dueAt: isoInstant.nullable(),
          extension: z
            .object({ until: isoInstant, reason: z.string().min(1), grantedBy: account, grantedAt: isoInstant, revision: z.number().int() })
            .nullable(),
          quiz: z
            .object({
              attemptLimit: z.number().int().positive().nullable(),
              counted: z.number().int().nonnegative(),
              attempts: z.array(
                z.object({
                  attemptId: z.string().guid(),
                  score: z.number().int().nonnegative(),
                  maxScore: z.number().int().nonnegative(),
                  passed: z.boolean(),
                  submittedAt: isoInstant,
                  voided: z.object({ at: isoInstant, by: account, reason: z.string().min(1) }).nullable(),
                }),
              ),
            })
            .nullable(),
        }),
      ),
    }),
  ),
});
export type AcademyLearnerProgress = z.infer<typeof academyLearnerProgressSchema>;

export const academyAddLearnerNoteInputSchema = z
  .object({ userId: account, body: z.string().trim().min(1).max(2000), key: requestKey })
  .strict();

export const academyMarkCompleteForInputSchema = z
  .object({ userId: account, itemSlug: z.string().trim().min(1).max(120), reason: reasonAsTyped, key: requestKey })
  .strict();

export const academyVoidQuizAttemptInputSchema = z
  .object({ userId: account, attemptId: z.string().guid(), reason: reasonAsTyped })
  .strict();

export const academyGrantLearnerExtensionInputSchema = z
  .object({ userId: account, itemSlug: z.string().trim().min(1).max(120), until: isoInstant, reason: reasonAsTyped, key: requestKey })
  .strict();

export const academyGrantAccessInputSchema = z
  .object({ userId: account, pathSlug: z.enum(ACADEMY_CURRICULUM_PATHS), reason: reasonAsTyped, expiresAt: isoInstant.nullable() })
  .strict();

export const academyReinstateAccessInputSchema = z
  .object({
    userId: account,
    grantId: z.string().guid(),
    reason: reasonAsTyped,
    expiresAt: isoInstant.nullable(),
    n: z.number().int().positive(),
  })
  .strict();

export const academyTagLearnersInputSchema = z
  .object({ userIds: z.array(account).min(1).max(200), tag: tagName, reason: reasonAsTyped })
  .strict();
export const academyUntagLearnerInputSchema = z.object({ userId: account, tag: tagName, reason: reasonAsTyped }).strict();

export const academyLearnerTagsSchema = z.array(z.object({ tag: z.string().min(1), learners: z.number().int().nonnegative() }));

export const academyLearnersInputSchema = z
  .object({ tag: tagName.optional(), limit: z.number().int().min(1).max(200).optional() })
  .strict();
export const academyLearnersSchema = z.object({
  tag: z.string().nullable(),
  rows: z.array(
    z.object({
      userId: account,
      paths: z.array(z.enum(ACADEMY_CURRICULUM_PATHS)),
      tags: z.array(z.string().min(1)),
    }),
  ),
});
export type AcademyLearners = z.infer<typeof academyLearnersSchema>;

export const academyLearnerChangeSchema = z.object({ userId: account, done: z.string().min(1) });
export type AcademyLearnerChange = z.infer<typeof academyLearnerChangeSchema>;
