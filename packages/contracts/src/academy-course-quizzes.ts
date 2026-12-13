import { z } from 'zod';
import { ACADEMY_QUIZ_REVIEW_MODES } from './academy-catalogue.js';

export const ACADEMY_COURSE_QUIZ_KINDS = ['quiz', 'survey'] as const;
export type AcademyCourseQuizKind = (typeof ACADEMY_COURSE_QUIZ_KINDS)[number];
export const ACADEMY_QUESTION_KINDS = ['single', 'multi', 'numeric', 'essay'] as const;
export type AcademyQuestionKind = (typeof ACADEMY_QUESTION_KINDS)[number];
export const ACADEMY_RESULTS_VISIBILITY = ['always', 'after_last_attempt', 'never'] as const;
export type AcademyResultsVisibility = (typeof ACADEMY_RESULTS_VISIBILITY)[number];
export const ACADEMY_QUIZ_SCORING_POLICIES = ['highest', 'latest', 'first', 'average'] as const;
export type AcademyQuizScoringPolicy = (typeof ACADEMY_QUIZ_SCORING_POLICIES)[number];
export const ACADEMY_COURSE_QUIZ_STATES = ['draft', 'published'] as const;
export type AcademyCourseQuizState = (typeof ACADEMY_COURSE_QUIZ_STATES)[number];
export const ACADEMY_COURSE_QUIZ_BLOCKERS = [
  'academy.quiz_no_questions',
  'academy.pass_mark_unset',
  'academy.scoring_policy_unset',
] as const;
export type AcademyCourseQuizBlocker = (typeof ACADEMY_COURSE_QUIZ_BLOCKERS)[number];
export const ACADEMY_QUIZ_MAX_QUESTIONS = 100;
export const ACADEMY_QUIZ_MAX_IP_RULES = 50;

const isoInstant = z.string().datetime({ offset: true });

export const ACADEMY_IP_RULE = /^(?:[0-9]{1,3}(?:\.[0-9]{1,3}){3}|[0-9a-fA-F:]*:[0-9a-fA-F:.]*)(?:\/[0-9]{1,3})?$/;
export const academyIpRuleSchema = z.string().trim().min(2).max(64).regex(ACADEMY_IP_RULE);

export const ACADEMY_CHOICE_ID = /^[A-Za-z0-9_-]{1,40}$/;
const choice = z.object({ id: z.string().regex(ACADEMY_CHOICE_ID), text: z.string().trim().min(1).max(500) }).strict();
export const ACADEMY_QUIZ_DECIMAL = /^-?(?:0|[1-9]\d{0,17})(?:\.\d{1,18})?$/;
const questionBase = {
  id: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(1).max(2000),
  points: z.number().int().min(1).max(1000),
};
const uniqueChoices = (choices: readonly { id: string }[]) => new Set(choices.map((c) => c.id)).size === choices.length;

export const academyCourseQuizQuestionShape = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('single'),
      ...questionBase,
      choices: z.array(choice).min(2).max(20),
      correctChoiceId: z.string().regex(ACADEMY_CHOICE_ID).nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('multi'),
      ...questionBase,
      choices: z.array(choice).min(2).max(20),
      correctChoiceIds: z.array(z.string().regex(ACADEMY_CHOICE_ID)).min(1).max(20).nullable(),
      partialCredit: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('numeric'),
      ...questionBase,
      answer: z.string().regex(ACADEMY_QUIZ_DECIMAL).nullable(),
      tolerance: z.string().regex(ACADEMY_QUIZ_DECIMAL),
    })
    .strict(),
  z.object({ kind: z.literal('essay'), ...questionBase }).strict(),
]);
export const academyCourseQuizQuestionSchema = academyCourseQuizQuestionShape
  .refine((q) => q.kind !== 'numeric' || !q.tolerance.startsWith('-'), { message: 'a tolerance is not negative', path: ['tolerance'] })
  .refine((q) => !('choices' in q) || uniqueChoices(q.choices), { message: 'choice ids are unique', path: ['choices'] })
  .refine((q) => q.kind !== 'single' || q.correctChoiceId === null || q.choices.some((c) => c.id === q.correctChoiceId), {
    message: 'the key is one of the choices',
    path: ['correctChoiceId'],
  })
  .refine(
    (q) =>
      q.kind !== 'multi' ||
      q.correctChoiceIds === null ||
      (new Set(q.correctChoiceIds).size === q.correctChoiceIds.length &&
        q.correctChoiceIds.every((id) => q.choices.some((c) => c.id === id))),
    { message: 'every key is one of the choices, once', path: ['correctChoiceIds'] },
  )
  .refine((q) => q.kind !== 'multi' || !q.partialCredit || q.correctChoiceIds === null || q.points % q.correctChoiceIds.length === 0, {
    message: 'with partial credit the points split into a whole share per correct choice',
    path: ['points'],
  });
export type AcademyCourseQuizQuestion = z.infer<typeof academyCourseQuizQuestionSchema>;

export const questionHasKey = (q: AcademyCourseQuizQuestion) =>
  q.kind === 'essay' ||
  (q.kind === 'single' ? q.correctChoiceId !== null : q.kind === 'multi' ? q.correctChoiceIds !== null : q.answer !== null);

const rules = {
  passMark: z.number().int().nonnegative().nullable(),
  attemptLimit: z.number().int().min(1).max(100).nullable(),
  scoringPolicy: z.enum(ACADEMY_QUIZ_SCORING_POLICIES).nullable(),
  timeLimitSeconds: z.number().int().min(1).max(86_400).nullable(),
  reviewMode: z.enum(ACADEMY_QUIZ_REVIEW_MODES),
  ipAllow: z.array(academyIpRuleSchema).min(1).max(ACADEMY_QUIZ_MAX_IP_RULES).nullable(),
  kind: z.enum(ACADEMY_COURSE_QUIZ_KINDS),
  anonymous: z.boolean(),
  resultsVisibility: z.enum(ACADEMY_RESULTS_VISIBILITY),
};

export const academyAdminCourseQuizSchema = z.object({
  itemId: z.string().guid(),
  courseId: z.string().guid(),
  title: z.string().min(1),
  revision: z.number().int().nonnegative(),
  state: z.enum(ACADEMY_COURSE_QUIZ_STATES),
  ...rules,
  accessCodeSet: z.boolean(),
  questions: z.array(academyCourseQuizQuestionSchema),
  savedBy: z.string().guid().nullable(),
  savedAt: isoInstant.nullable(),
  publishedAt: isoInstant.nullable(),
  attempts: z.number().int().nonnegative(),
  pendingReview: z.number().int().nonnegative(),
  responses: z.number().int().nonnegative(),
  blockers: z.array(z.enum(ACADEMY_COURSE_QUIZ_BLOCKERS)),
});
export type AcademyAdminCourseQuiz = z.infer<typeof academyAdminCourseQuizSchema>;

export const academyCourseQuizInputSchema = z.object({ itemId: z.string().guid() }).strict();

export const academySaveCourseQuizInputSchema = z
  .object({
    itemId: z.string().guid(),
    revision: z.number().int().nonnegative(),
    ...rules,
    accessCode: z.string().trim().min(4).max(64).nullable().optional(),
    questions: z.array(academyCourseQuizQuestionSchema).max(ACADEMY_QUIZ_MAX_QUESTIONS),
  })
  .strict()
  .refine((v) => new Set(v.questions.map((q) => q.id)).size === v.questions.length, {
    message: 'question ids are unique',
    path: ['questions'],
  })
  .refine((v) => v.kind === 'survey' || v.questions.every(questionHasKey), {
    message: 'a graded quiz has the key to every question',
    path: ['questions'],
  })
  .refine((v) => v.kind === 'survey' || !v.anonymous, { message: 'only a survey is anonymous', path: ['anonymous'] })
  .refine((v) => v.resultsVisibility !== 'after_last_attempt' || v.attemptLimit !== null, {
    message: 'results after the last attempt need an attempt limit',
    path: ['resultsVisibility'],
  });
export type AcademySaveCourseQuizInput = z.infer<typeof academySaveCourseQuizInputSchema>;

export const academySetCourseQuizStateInputSchema = z
  .object({ itemId: z.string().guid(), state: z.enum(ACADEMY_COURSE_QUIZ_STATES), reason: z.string().trim().min(1).max(500) })
  .strict();
export type AcademySetCourseQuizStateInput = z.infer<typeof academySetCourseQuizStateInputSchema>;

export const academyLearnerCourseQuizSchema = z.object({
  itemId: z.string().guid(),
  courseSlug: z.string().min(1),
  courseTitle: z.string().min(1),
  title: z.string().min(1),
  kind: z.enum(ACADEMY_COURSE_QUIZ_KINDS),
  anonymous: z.boolean(),
  passMark: z.number().int().nonnegative().nullable(),
  attemptLimit: z.number().int().positive().nullable(),
  timeLimitSeconds: z.number().int().positive().nullable(),
  reviewMode: z.enum(ACADEMY_QUIZ_REVIEW_MODES),
  resultsVisibility: z.enum(ACADEMY_RESULTS_VISIBILITY),
  accessCodeRequired: z.boolean(),
  attemptsUsed: z.number().int().nonnegative(),
  responded: z.boolean(),
  questions: z.array(
    z.object({
      id: z.string().min(1),
      prompt: z.string().min(1),
      kind: z.enum(ACADEMY_QUESTION_KINDS),
      points: z.number().int().positive(),
      choices: z.array(z.object({ id: z.string().min(1), text: z.string().min(1) })).nullable(),
    }),
  ),
});
export type AcademyLearnerCourseQuiz = z.infer<typeof academyLearnerCourseQuizSchema>;

export const academyCourseQuizAnswerSchema = z.union([z.string().max(10_000), z.array(z.string().regex(ACADEMY_CHOICE_ID)).max(20)]);
export type AcademyCourseQuizAnswer = z.infer<typeof academyCourseQuizAnswerSchema>;

export const academyCourseQuizAttemptSchema = z.object({
  attemptId: z.string().guid(),
  itemId: z.string().guid(),
  number: z.number().int().positive(),
  startedAt: isoInstant,
  deadlineAt: isoInstant.nullable(),
  secondsLeft: z.number().int().nonnegative().nullable(),
  answers: z.record(z.string(), academyCourseQuizAnswerSchema),
  result: z
    .discriminatedUnion('state', [
      z.object({
        state: z.literal('graded'),
        score: z.number().int().nonnegative(),
        maxScore: z.number().int().nonnegative(),
        pass: z.boolean(),
        finishedAt: isoInstant,
        review: z
          .array(
            z.object({
              questionId: z.string(),
              kind: z.enum(ACADEMY_QUESTION_KINDS),
              given: academyCourseQuizAnswerSchema.nullable(),
              key: academyCourseQuizAnswerSchema.nullable(),
              earned: z.number().int().nonnegative(),
              points: z.number().int().positive(),
            }),
          )
          .nullable(),
      }),
      z.object({ state: z.literal('pending_review'), finishedAt: isoInstant }),
      z.object({ state: z.literal('withheld'), finishedAt: isoInstant }),
    ])
    .nullable(),
});
export type AcademyCourseQuizAttempt = z.infer<typeof academyCourseQuizAttemptSchema>;

export const academyAnswerCourseQuizInputSchema = z
  .object({ attemptId: z.string().guid(), questionId: z.string().min(1).max(80), answer: academyCourseQuizAnswerSchema })
  .strict();
export type AcademyAnswerCourseQuizInput = z.infer<typeof academyAnswerCourseQuizInputSchema>;
export const academyFinishCourseQuizInputSchema = z.object({ attemptId: z.string().guid() }).strict();

export const academySubmitCourseSurveyInputSchema = z
  .object({
    itemId: z.string().guid(),
    clientToken: z.string().min(16).max(128),
    answers: z.record(z.string().min(1).max(80), academyCourseQuizAnswerSchema),
  })
  .strict();
export type AcademySubmitCourseSurveyInput = z.infer<typeof academySubmitCourseSurveyInputSchema>;
export const academySurveySubmittedSchema = z.object({ itemId: z.string().guid(), anonymous: z.boolean(), submittedAt: isoInstant });

export const academyCourseQuizReviewSchema = z.object({
  attemptId: z.string().guid(),
  alias: z.number().int().positive(),
  number: z.number().int().positive(),
  finishedAt: isoInstant,
  autoScore: z.number().int().nonnegative(),
  essays: z.array(
    z.object({ questionId: z.string(), prompt: z.string(), points: z.number().int().positive(), text: z.string().nullable() }),
  ),
});
export type AcademyCourseQuizReview = z.infer<typeof academyCourseQuizReviewSchema>;
export const academyCourseQuizReviewsSchema = z.array(academyCourseQuizReviewSchema);

export const academyScoreCourseQuizEssaysInputSchema = z
  .object({
    itemId: z.string().guid(),
    attemptId: z.string().guid(),
    points: z.record(z.string().min(1).max(80), z.number().int().nonnegative().max(1000)),
  })
  .strict();
export type AcademyScoreCourseQuizEssaysInput = z.infer<typeof academyScoreCourseQuizEssaysInputSchema>;

export const academyStartCourseQuizInputSchema = z
  .object({ itemId: z.string().guid(), accessCode: z.string().trim().max(64).nullable() })
  .strict();
export type AcademyStartCourseQuizInput = z.infer<typeof academyStartCourseQuizInputSchema>;

export const academyFixCourseQuizKeyInputSchema = z
  .object({
    itemId: z.string().guid(),
    revision: z.number().int().nonnegative(),
    questions: z.array(academyCourseQuizQuestionSchema).max(ACADEMY_QUIZ_MAX_QUESTIONS),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademyFixCourseQuizKeyInput = z.infer<typeof academyFixCourseQuizKeyInputSchema>;

export const academyRescoreCourseQuizInputSchema = z
  .object({ itemId: z.string().guid(), reason: z.string().trim().min(1).max(500) })
  .strict();
export type AcademyRescoreCourseQuizInput = z.infer<typeof academyRescoreCourseQuizInputSchema>;

export const academyOverrideCourseQuizScoreInputSchema = z
  .object({
    itemId: z.string().guid(),
    attemptId: z.string().guid(),
    questionId: z.string().min(1).max(80),
    points: z.number().int().nonnegative().max(1000),
    n: z.number().int().positive(),
    comment: z.string().trim().max(2000).nullable(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademyOverrideCourseQuizScoreInput = z.infer<typeof academyOverrideCourseQuizScoreInputSchema>;

export const academyCourseQuizScoreEventSchema = z.object({
  n: z.number().int().positive(),
  kind: z.enum(['override', 'rescore', 'curve']),
  questionId: z.string().nullable(),
  revision: z.number().int().positive().nullable(),
  previousScore: z.number().int().nonnegative(),
  score: z.number().int().nonnegative(),
  passed: z.boolean(),
  comment: z.string().nullable(),
  reason: z.string(),
  at: isoInstant,
});
export type AcademyCourseQuizScoreEvent = z.infer<typeof academyCourseQuizScoreEventSchema>;

export const academyCourseQuizAttemptsSchema = z.object({
  itemId: z.string().guid(),
  title: z.string(),
  revision: z.number().int().nonnegative(),
  passMark: z.number().int().nonnegative().nullable(),
  attempts: z.array(
    z.object({
      attemptId: z.string().guid(),
      alias: z.number().int().positive(),
      number: z.number().int().positive(),
      finishedAt: isoInstant,
      state: z.enum(['pending_review', 'graded']),
      originalScore: z.number().int().nonnegative().nullable(),
      score: z.number().int().nonnegative().nullable(),
      maxScore: z.number().int().nonnegative(),
      passed: z.boolean().nullable(),
      passMark: z.number().int().nonnegative(),
      rescoreDue: z.boolean(),
      questions: z.array(
        z.object({ questionId: z.string(), prompt: z.string(), points: z.number().int().positive(), earned: z.number().nullable() }),
      ),
      events: z.array(academyCourseQuizScoreEventSchema),
      nextN: z.number().int().positive(),
    }),
  ),
});
export type AcademyCourseQuizAttempts = z.infer<typeof academyCourseQuizAttemptsSchema>;

export const academyRescoreCourseQuizResultSchema = z.object({
  revision: z.number().int().positive(),
  rescored: z.array(
    z.object({ alias: z.number().int().positive(), number: z.number().int().positive(), from: z.number(), to: z.number() }),
  ),
  attempts: academyCourseQuizAttemptsSchema,
});
export type AcademyRescoreCourseQuizResult = z.infer<typeof academyRescoreCourseQuizResultSchema>;

export const ACADEMY_CURVE_FILE_MAX_CHARS = 900_000;
export const academyCurveCourseQuizInputSchema = z
  .object({
    itemId: z.string().guid(),
    fileName: z.string().trim().min(1).max(200),
    csv: z.string().min(1).max(ACADEMY_CURVE_FILE_MAX_CHARS),
    dryRun: z.boolean(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademyCurveCourseQuizInput = z.infer<typeof academyCurveCourseQuizInputSchema>;
export const academyCurveCourseQuizResultSchema = z.object({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  fileName: z.string().min(1),
  dryRun: z.boolean(),
  repeated: z.boolean(),
  applied: z.boolean(),
  rows: z.array(
    z.object({
      line: z.number().int().positive(),
      alias: z.number().int().positive(),
      number: z.number().int().positive(),
      from: z.number().int().nonnegative(),
      to: z.number().int().nonnegative(),
    }),
  ),
  rejected: z.array(
    z.object({
      line: z.number().int().positive(),
      alias: z.number().int().positive().nullable(),
      code: z.string().min(1),
      message: z.string().min(1),
    }),
  ),
});
export type AcademyCurveCourseQuizResult = z.infer<typeof academyCurveCourseQuizResultSchema>;

export const academyCourseQuizAnalyticsSchema = z.object({
  itemId: z.string().guid(),
  title: z.string(),
  revision: z.number().int().nonnegative(),
  graded: z.number().int().nonnegative(),
  learners: z.number().int().nonnegative(),
  scoreDistribution: z.array(z.object({ score: z.number().int().nonnegative(), count: z.number().int().nonnegative() })),
  items: z.array(
    z.object({
      questionId: z.string(),
      prompt: z.string(),
      kind: z.enum(['single', 'multi', 'numeric', 'essay']),
      points: z.number().int().positive(),
      attempts: z.number().int().nonnegative(),
      fullMarksShare: z.string().nullable(),
      meanPoints: z.string().nullable(),
      firstAttemptFullMarksShare: z.string().nullable(),
    }),
  ),
});
export type AcademyCourseQuizAnalytics = z.infer<typeof academyCourseQuizAnalyticsSchema>;

export const academyCourseQuizAnswersSchema = z.object({
  itemId: z.string().guid(),
  rows: z.array(
    z.object({
      learner: z.string(),
      attempt: z.number().int().positive(),
      questionId: z.string(),
      answer: academyCourseQuizAnswerSchema.nullable(),
      earned: z.number(),
    }),
  ),
});
export type AcademyCourseQuizAnswers = z.infer<typeof academyCourseQuizAnswersSchema>;
