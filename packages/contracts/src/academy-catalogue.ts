import { z } from 'zod';

export const ACADEMY_CURRICULUM_PATHS = ['foundations', 'markets', 'builder', 'sovereign'] as const;
export const ACADEMY_CURRICULUM_KINDS = ['playbook', 'workbook', 'lesson'] as const;
export const ACADEMY_ITEM_TYPES = ['lesson', 'quiz', 'assignment'] as const;
export type AcademyItemType = (typeof ACADEMY_ITEM_TYPES)[number];
export const ACADEMY_PUBLIC_CATALOGUE_SORTS = ['recommended', 'name_asc', 'name_desc'] as const;
export type AcademyPublicCatalogueSort = (typeof ACADEMY_PUBLIC_CATALOGUE_SORTS)[number];

export const academyCurriculumSummarySchema = z.object({
  slug: z.string().min(1),
  title: z.string().min(1),
  kind: z.enum(ACADEMY_CURRICULUM_KINDS),
  path: z.enum(ACADEMY_CURRICULUM_PATHS),
  order: z.number().int(),
  summary: z.string(),
  estimatedMinutes: z.number().int().positive(),
});
export type AcademyCurriculumSummary = z.infer<typeof academyCurriculumSummarySchema>;

export const academyPublicCatalogueInputSchema = z
  .object({
    q: z.string().max(120).optional(),
    path: z.enum(ACADEMY_CURRICULUM_PATHS).optional(),
    kind: z.enum(ACADEMY_CURRICULUM_KINDS).optional(),
    sort: z.enum(ACADEMY_PUBLIC_CATALOGUE_SORTS).optional(),
    limit: z.number().optional(),
  })
  .strict();
export type AcademyPublicCatalogueInput = z.infer<typeof academyPublicCatalogueInputSchema>;

export const academyPublicItemSchema = academyCurriculumSummarySchema.extend({
  body: z.string(),
  objectives: z.array(z.string()),
  keyTerms: z.array(z.object({ term: z.string(), definition: z.string() })),
  selfCheck: z.array(z.string()),
});
export type AcademyPublicItem = z.infer<typeof academyPublicItemSchema>;

export const academyPublicVideoSchema = z.object({ slug: z.string(), title: z.string(), path: z.enum(ACADEMY_CURRICULUM_PATHS) });
export type AcademyPublicVideo = z.infer<typeof academyPublicVideoSchema>;

export const academyPublicCourseSchema = z.object({
  slug: z.enum(ACADEMY_CURRICULUM_PATHS),
  summary: z.string().nullable(),
  instructor: z.string().nullable(),
  outcomes: z.array(z.string()),
  syllabus: z.array(academyCurriculumSummarySchema.extend({ type: z.enum(ACADEMY_ITEM_TYPES) })).min(1),
  certificate: z.string().nullable(),
});
export type AcademyPublicCourse = z.infer<typeof academyPublicCourseSchema>;

export const academyPublicCourseCardSchema = z.object({
  slug: z.enum(ACADEMY_CURRICULUM_PATHS),
  items: z.number().int().positive(),
  estimatedMinutes: z.number().int().positive(),
});
export type AcademyPublicCourseCard = z.infer<typeof academyPublicCourseCardSchema>;

export const academyPublicHubLessonSchema = z.object({
  title: z.string().min(1),
  courseTitle: z.string().min(1),
  courseSlug: z.string().min(1).nullable(),
});
export type AcademyPublicHubLesson = z.infer<typeof academyPublicHubLessonSchema>;
export const academyPublicHubSchema = z.object({
  featured: academyCurriculumSummarySchema.nullable(),
  lesson: academyPublicHubLessonSchema.nullable().default(null),
});
export type AcademyPublicHub = z.infer<typeof academyPublicHubSchema>;

export const ACADEMY_ENROLMENT_TRACKS = ['audit', 'certificate'] as const;
export type AcademyEnrolmentTrack = (typeof ACADEMY_ENROLMENT_TRACKS)[number];
export const ACADEMY_ENROLMENT_CLOSED_REASONS = [
  'unpublished',
  'hidden',
  'no_price',
  'window_not_started',
  'window_ended',
  'full',
  'payments_off',
] as const;
export type AcademyEnrolmentClosedReason = (typeof ACADEMY_ENROLMENT_CLOSED_REASONS)[number];

const isoInstant = z.string().datetime({ offset: true });

const enrolmentTerms = <S extends z.ZodTypeAny>(slug: S) =>
  z
    .object({
      slug,
      startsAt: isoInstant.nullable(),
      seatCap: z.number().int().positive().nullable(),
      seatsRemaining: z.number().int().nonnegative().nullable(),
      closed: z.enum(ACADEMY_ENROLMENT_CLOSED_REASONS).nullable(),
      tracks: z
        .array(
          z.object({
            track: z.enum(ACADEMY_ENROLMENT_TRACKS),
            free: z.boolean(),
            closed: z.enum(ACADEMY_ENROLMENT_CLOSED_REASONS).nullable(),
          }),
        )
        .min(1),
      enrolment: z.object({ track: z.enum(ACADEMY_ENROLMENT_TRACKS), enrolledAt: isoInstant }).nullable(),
      activationMail: z.literal('vendor.email').nullable(),
    })
    .refine((row) => (row.seatCap === null) === (row.seatsRemaining === null), {
      message: 'seatsRemaining is set exactly when a seat cap is',
    });
export const academyCourseEnrolmentSchema = enrolmentTerms(z.enum(ACADEMY_CURRICULUM_PATHS));
export const academyAuthoredCourseEnrolmentSchema = enrolmentTerms(z.string().min(1));
export type AcademyAuthoredCourseEnrolment = z.infer<typeof academyAuthoredCourseEnrolmentSchema>;
export type AcademyCourseEnrolment = z.infer<typeof academyCourseEnrolmentSchema>;

export const academyEnrolCourseInputSchema = z
  .object({ slug: z.string().min(1).max(64), track: z.enum(ACADEMY_ENROLMENT_TRACKS) })
  .strict();
export type AcademyEnrolCourseInput = z.infer<typeof academyEnrolCourseInputSchema>;

export const ACADEMY_MY_COURSE_STATUSES = ['in_progress', 'completed', 'future_start'] as const;
export const academyMyCourseSchema = z
  .object({
    slug: z.enum(ACADEMY_CURRICULUM_PATHS),
    status: z.enum(ACADEMY_MY_COURSE_STATUSES),
    enrolledAt: isoInstant,
    startsAt: isoInstant.nullable(),
    items: z.number().int().positive(),
    completed: z.number().int().nonnegative(),
    firstItemSlug: z.string().min(1),
    resumeItemSlug: z.string().min(1).nullable(),
  })
  .refine((row) => row.completed <= row.items, { message: 'more items completed than the course has' });
export type AcademyMyCourse = z.infer<typeof academyMyCourseSchema>;

export const ACADEMY_ACCESS_SOURCES = ['free', 'purchase', 'staff', 'invitation'] as const;
export const academyAccessGrantSchema = z.object({
  slug: z.enum(ACADEMY_CURRICULUM_PATHS),
  source: z.enum(ACADEMY_ACCESS_SOURCES),
  grantedAt: isoInstant,
  expiresAt: isoInstant.nullable(),
});
export type AcademyAccessGrant = z.infer<typeof academyAccessGrantSchema>;

export const ACADEMY_ITEM_STATES = ['locked', 'unlocked', 'started', 'completed'] as const;
export const ACADEMY_COMPLETION_RULES = ['view', 'score', 'watch'] as const;
export type AcademyCompletionRule = (typeof ACADEMY_COMPLETION_RULES)[number];
export const academyCourseOutlineItemSchema = z.object({
  slug: z.string().min(1),
  title: z.string().min(1),
  kind: z.enum(ACADEMY_CURRICULUM_KINDS),
  type: z.enum(ACADEMY_ITEM_TYPES),
  state: z.enum(ACADEMY_ITEM_STATES),
  lock: z.enum(['prerequisite', 'window']).nullable(),
  missing: z.array(z.string().min(1)),
  opensAt: isoInstant.nullable(),
  rule: z.enum(ACADEMY_COMPLETION_RULES),
  ruleMet: z.boolean(),
  completedAt: isoInstant.nullable(),
  dueAt: isoInstant.nullable().optional(),
  dueExtended: z.boolean().optional(),
});
export type AcademyCourseOutlineItem = z.infer<typeof academyCourseOutlineItemSchema>;
export const academyCourseOutlineSchema = z.object({
  slug: z.enum(ACADEMY_CURRICULUM_PATHS),
  items: z.array(academyCourseOutlineItemSchema).min(1),
});
export type AcademyCourseOutline = z.infer<typeof academyCourseOutlineSchema>;

export const academyItemCompletionSchema = z.object({ userId: z.string().guid(), itemSlug: z.string().min(1), completedAt: isoInstant });
export type AcademyItemCompletion = z.infer<typeof academyItemCompletionSchema>;

export const academyUndoCompletionInputSchema = z
  .object({ itemSlug: z.string().min(1).max(120), completedAt: isoInstant, clientRequestId: z.string().trim().min(1).max(200) })
  .strict();
export const academyUndoCompletionSchema = z.object({
  userId: z.string().guid(),
  itemSlug: z.string().min(1),
  undoneAt: isoInstant.nullable(),
});
export type AcademyUndoCompletion = z.infer<typeof academyUndoCompletionSchema>;

export const ACADEMY_QUIZ_REVIEW_MODES = ['answers', 'score_only'] as const;
export type AcademyQuizReviewMode = (typeof ACADEMY_QUIZ_REVIEW_MODES)[number];
const quizChoice = z.object({ id: z.string().min(1).max(80), text: z.string().min(1).max(500) });
export const academyQuizSchema = z.object({
  slug: z.string().min(1),
  kind: z.literal('quiz'),
  passMark: z.number().int().nonnegative(),
  timeLimitSeconds: z.number().int().positive().nullable(),
  attemptLimit: z.number().int().positive().nullable(),
  reviewMode: z.enum(ACADEMY_QUIZ_REVIEW_MODES),
  questions: z.array(
    z.object({
      id: z.string().min(1),
      prompt: z.string().min(1),
      kind: z.literal('single'),
      points: z.number().int().positive(),
      choices: z.array(quizChoice),
    }),
  ),
});
export type AcademyQuiz = z.infer<typeof academyQuizSchema>;

export const academyQuizAttemptSchema = z.object({
  attemptId: z.string().guid(),
  slug: z.string().min(1),
  number: z.number().int().positive(),
  startedAt: isoInstant,
  deadlineAt: isoInstant.nullable(),
  secondsLeft: z.number().int().nonnegative().nullable(),
  answers: z.record(z.string(), z.string()),
  result: z
    .discriminatedUnion('hidden', [
      z.object({
        hidden: z.literal(false),
        score: z.number().int().nonnegative(),
        maxScore: z.number().int().nonnegative(),
        pass: z.boolean(),
        finishedAt: isoInstant,
      }),
      z.object({ hidden: z.literal(true), hiddenUntil: isoInstant, finishedAt: isoInstant }),
    ])
    .nullable(),
});
export type AcademyQuizAttempt = z.infer<typeof academyQuizAttemptSchema>;

export const academyQuizReviewSchema = z.object({
  attemptId: z.string().guid(),
  slug: z.string().min(1),
  number: z.number().int().positive(),
  score: z.number().int().nonnegative(),
  maxScore: z.number().int().nonnegative(),
  pass: z.boolean(),
  finishedAt: isoInstant,
  reviewMode: z.enum(ACADEMY_QUIZ_REVIEW_MODES),
  questions: z
    .array(
      z.object({
        id: z.string().min(1),
        prompt: z.string().min(1),
        choices: z.array(quizChoice),
        chosenChoiceId: z.string().nullable(),
        correctChoiceId: z.string(),
        correct: z.boolean(),
      }),
    )
    .nullable(),
});
export type AcademyQuizReview = z.infer<typeof academyQuizReviewSchema>;

export const academySetQuizInputSchema = z
  .object({
    slug: z.string().min(1).max(120),
    quiz: z
      .object({
        passMark: z.number().int().nonnegative().nullable(),
        attemptLimit: z.number().int().positive().nullable(),
        timeLimitSeconds: z.number().int().positive().nullable(),
        reviewMode: z.enum(ACADEMY_QUIZ_REVIEW_MODES),
        resultsHiddenUntil: isoInstant.nullable().optional(),
        questions: z
          .array(
            z.object({
              id: z.string().min(1).max(80),
              prompt: z.string().min(1).max(2000),
              points: z.number().int().positive(),
              choices: z.array(quizChoice).min(2).max(20),
              correctChoiceId: z.string().min(1).max(80),
            }),
          )
          .min(1)
          .max(100),
      })
      .nullable(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademySetQuizInput = z.infer<typeof academySetQuizInputSchema>;

const percent = z.string().regex(/^\d{1,3}\.\d$/);
export const academyCourseProgressSchema = z.object({
  slug: z.enum(ACADEMY_CURRICULUM_PATHS),
  visible: z.number().int().positive(),
  completed: z.number().int().nonnegative(),
  percent,
  items: z.array(
    z.object({
      slug: z.string().min(1),
      title: z.string().min(1),
      kind: z.enum(ACADEMY_CURRICULUM_KINDS),
      completedAt: isoInstant.nullable(),
    }),
  ),
});
export const academyCourseProgressAddsUp = (row: AcademyCourseProgress) => row.completed <= row.visible && row.items.length === row.visible;
export type AcademyCourseProgress = z.infer<typeof academyCourseProgressSchema>;

export const ACADEMY_GRADE_TYPES = ['quiz'] as const;
const points = z.string().regex(/^\d+$/);
export const academyGradesSchema = z.object({
  rows: z.array(
    z.discriminatedUnion('pending', [
      z.object({
        pending: z.literal(false),
        slug: z.string().min(1),
        title: z.string().min(1),
        type: z.enum(ACADEMY_GRADE_TYPES),
        attempts: z.number().int().positive(),
        score: points,
        possible: points,
        percent,
        passed: z.boolean(),
      }),
      z.object({
        pending: z.literal(true),
        slug: z.string().min(1),
        title: z.string().min(1),
        type: z.enum(ACADEMY_GRADE_TYPES),
        attempts: z.number().int().positive(),
        hiddenUntil: isoInstant,
      }),
    ]),
  ),
  averages: z.array(z.object({ type: z.enum(ACADEMY_GRADE_TYPES), percent, count: z.number().int().positive() })),
});
export type AcademyGrades = z.infer<typeof academyGradesSchema>;

export const ACADEMY_COURSE_GRADE_TYPES = ['assignment'] as const;
const decimal = z.string().regex(/^\d+(?:\.\d{1,2})?$/);
export const academyCourseGradesSchema = z.object({
  slug: z.string().min(1),
  title: z.string().min(1),
  rows: z.array(
    z.discriminatedUnion('state', [
      z.object({
        state: z.literal('graded'),
        itemId: z.string().guid(),
        title: z.string().min(1),
        type: z.enum(ACADEMY_COURSE_GRADE_TYPES),
        score: decimal,
        possible: decimal,
      }),
      z.object({
        state: z.enum(['handed_in', 'not_attempted', 'withdrawn']),
        itemId: z.string().guid(),
        title: z.string().min(1),
        type: z.enum(ACADEMY_COURSE_GRADE_TYPES),
        possible: decimal,
      }),
    ]),
  ),
  averages: z.array(z.object({ type: z.enum(ACADEMY_COURSE_GRADE_TYPES), percent, count: z.number().int().positive() })),
});
export type AcademyCourseGrades = z.infer<typeof academyCourseGradesSchema>;

export const academyProgressPageSchema = z.object({
  courses: z.array(academyCourseProgressSchema),
  grades: academyGradesSchema,
  courseGrades: z.array(academyCourseGradesSchema),
});
export type AcademyProgressPage = z.infer<typeof academyProgressPageSchema>;

export const academyPlannerTodoSchema = z.object({
  id: z.string().guid(),
  text: z.string().min(1).max(200),
  createdAt: isoInstant,
  doneAt: isoInstant.nullable(),
});
export type AcademyPlannerTodo = z.infer<typeof academyPlannerTodoSchema>;
export const academyGoalSchema = z.object({
  itemsPerWeek: z.number().int().positive(),
  reminder: z.boolean(),
  setAt: isoInstant,
  doneThisWeek: z.number().int().nonnegative(),
});
export const academyPlannerSchema = z.object({
  todos: z.array(academyPlannerTodoSchema),
  todoLimit: z.number().int().positive().nullable(),
  revision: z.number().int().nonnegative(),
  goal: academyGoalSchema.nullable(),
  reminderMail: z.literal('vendor.email'),
});
export type AcademyPlanner = z.infer<typeof academyPlannerSchema>;
export const academyAddTodoInputSchema = z
  .object({ clientKey: z.string().trim().min(1).max(120), text: z.string().trim().min(1).max(200) })
  .strict();
export const academySetTodoDoneInputSchema = z.object({ todoId: z.string().guid(), done: z.boolean() }).strict();
export const academyRemoveTodoInputSchema = z.object({ todoId: z.string().guid() }).strict();
export const academySetGoalInputSchema = z.object({ itemsPerWeek: z.number().int(), reminder: z.boolean() }).strict();
export const academyGoalReminderSchema = z.object({ sent: z.literal(false), mail: z.literal('vendor.email') });

export const academyItemVideoSchema = z.object({ itemSlug: z.string().min(1), videoSlug: z.string().min(1).nullable() });
export type AcademyItemVideo = z.infer<typeof academyItemVideoSchema>;
export const academySetItemVideoInputSchema = z
  .object({
    itemSlug: z.string().min(1).max(120),
    videoSlug: z.string().min(1).max(120).nullable(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const academyVideoCueSchema = z.object({
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().positive(),
  text: z.string().min(1).max(1000),
});
export type AcademyVideoCue = z.infer<typeof academyVideoCueSchema>;
const languageTag = z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8})*$/);
export const academyVideoTrackSchema = z.object({
  language: languageTag,
  label: z.string().min(1).max(60),
  cues: z.array(academyVideoCueSchema),
});
export type AcademyVideoTrack = z.infer<typeof academyVideoTrackSchema>;

export const academyVideoPlayerSchema = z.object({
  slug: z.string().min(1),
  title: z.string().min(1),
  renditions: z.array(z.object({ id: z.literal('original') })).min(1),
  tracks: z.array(academyVideoTrackSchema),
  saveEverySeconds: z.number().int().positive().nullable(),
  watchThresholdSeconds: z.number().int().positive().nullable(),
});
export type AcademyVideoPlayer = z.infer<typeof academyVideoPlayerSchema>;
export const academySetVideoTracksInputSchema = z
  .object({
    videoSlug: z.string().min(1).max(120),
    tracks: z
      .array(z.object({ language: languageTag, label: z.string().trim().min(1).max(60), vtt: z.string().min(1).max(200_000) }))
      .max(12),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();

export const academyVideoPositionSchema = z.object({
  videoSlug: z.string().min(1),
  positionSeconds: z.number().int().nonnegative().nullable(),
});
export const academyVideoPositionSavedSchema = academyVideoPositionSchema.extend({ completedItems: z.array(z.string().min(1)) });
export const academyVideoPlaybackSchema = z.object({
  slug: z.string().min(1),
  playbackUrl: z.string().url(),
  expiresAt: isoInstant,
  grant: z.string().min(1),
});
export type AcademyVideoPlayback = z.infer<typeof academyVideoPlaybackSchema>;

export const ACADEMY_PURCHASE_STATES = [
  'awaiting_signature',
  'submitted',
  'confirmed',
  'posted',
  'failed',
  'refunding',
  'refunded',
] as const;
export type AcademyPurchaseState = (typeof ACADEMY_PURCHASE_STATES)[number];

const txHash = z.string().regex(/^0x[0-9a-f]{64}$/);
const address = z.string().regex(/^0x[0-9a-f]{40}$/);

export const academyCoursePurchaseSchema = z
  .object({
    key: z.string().min(1),
    state: z.enum(ACADEMY_PURCHASE_STATES),
    amount: z.string().min(1),
    asset: z.string().min(1),
    chainId: z.number().int().positive(),
    token: address,
    receiver: address,
    payer: address,
    txHash: txHash.nullable(),
    failure: z.string().nullable(),
    grant: z.enum(['granted', 'revoked']).nullable(),
    refund: z.object({ txHash: txHash.nullable(), reason: z.string() }).nullable(),
    createdAt: isoInstant,
    postedAt: isoInstant.nullable(),
    refundedAt: isoInstant.nullable(),
  })
  .strict();
export type AcademyCoursePurchase = z.infer<typeof academyCoursePurchaseSchema>;

export const academyCoursePurchaseViewSchema = z
  .object({
    slug: z.string().min(1),
    pricing: z.enum(['free', 'paid']),
    price: z.string().nullable(),
    asset: z.string().nullable(),
    wallet: z.union([
      z.object({ state: z.literal('on'), chainId: z.number().int().positive(), token: address, receiver: address }).strict(),
      z.object({ state: z.literal('off'), code: z.enum(['academy.payments_off', 'academy.price_unset']) }).strict(),
    ]),
    card: z.object({ state: z.literal('off'), code: z.literal('rail.card') }).strict(),
    purchase: academyCoursePurchaseSchema.nullable(),
    request: z
      .object({ chainId: z.number().int().positive(), to: address, data: z.string().regex(/^0x[0-9a-f]+$/) })
      .strict()
      .nullable(),
  })
  .strict();
export type AcademyCoursePurchaseView = z.infer<typeof academyCoursePurchaseViewSchema>;

export const academyBuyCourseInputSchema = z
  .object({ slug: z.string().min(1).max(64), wallet: z.string().regex(/^0x[0-9a-fA-F]{40}$/) })
  .strict();
export const academyPurchasePaymentInputSchema = z
  .object({ key: z.string().min(1).max(200), txHash: z.string().regex(/^0x[0-9a-fA-F]{64}$/) })
  .strict();
export const academyPurchaseKeyInputSchema = z.object({ key: z.string().min(1).max(200) }).strict();
export const academyRefundPurchaseInputSchema = z
  .object({ key: z.string().min(1).max(200), reason: z.string().trim().min(1).max(500) })
  .strict();
export const academyStaffPurchaseSchema = academyCoursePurchaseSchema
  .extend({
    course: z.string().min(1),
    userId: z.string().guid(),
    ledgerTxId: z.string().nullable(),
    refundLedgerTxId: z.string().nullable(),
  })
  .strict();
export type AcademyStaffPurchase = z.infer<typeof academyStaffPurchaseSchema>;
