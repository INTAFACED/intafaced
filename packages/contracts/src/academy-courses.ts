import { z } from 'zod';
import { ACADEMY_COURSE_PACING } from './academy-course-release.js';
import { academyLatePolicySchema } from './academy-course-gradebook.js';

export const ACADEMY_COURSE_STATES = ['draft', 'published', 'concluded', 'archived', 'deleted'] as const;
export type AcademyCourseState = (typeof ACADEMY_COURSE_STATES)[number];
export const ACADEMY_COURSE_PRICING = ['free', 'paid'] as const;
export type AcademyCoursePricing = (typeof ACADEMY_COURSE_PRICING)[number];
export const ACADEMY_COURSE_MOVES = ['published'] as const;

export const ACADEMY_COURSE_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const academyCourseSlugSchema = z.string().min(3).max(64).regex(ACADEMY_COURSE_SLUG);
export const ACADEMY_PRICE = /^(?:0|[1-9]\d{0,19})(?:\.\d{1,18})?$/;
export const academyPriceSchema = z
  .string()
  .regex(ACADEMY_PRICE)
  .refine((v) => /[1-9]/.test(v), { message: 'a price is more than zero' });
export const academyPriceAssetSchema = z.string().regex(/^[A-Z][A-Z0-9]{1,11}$/);

const details = {
  title: z.string().trim().min(1).max(120),
  summary: z.string().trim().max(1000).nullable(),
  thumbnailUrl: z.string().max(2048).url().startsWith('https://').nullable(),
  pricing: z.enum(ACADEMY_COURSE_PRICING),
  price: academyPriceSchema.nullable(),
  priceAsset: academyPriceAssetSchema.nullable(),
};

type Details = { pricing: AcademyCoursePricing; price: string | null; priceAsset: string | null };
const pricingHolds = (d: Details) => (d.price === null) === (d.priceAsset === null) && (d.pricing === 'paid' || d.price === null);
const PRICING_RULE = { message: 'a price comes with its asset, and only a paid course has one' };

export const academyCreateCourseInputSchema = z
  .object({ slug: academyCourseSlugSchema, ...details })
  .strict()
  .refine(pricingHolds, PRICING_RULE);
export type AcademyCreateCourseInput = z.infer<typeof academyCreateCourseInputSchema>;

export const academyUpdateCourseInputSchema = z
  .object({ courseId: z.string().guid(), revision: z.number().int().positive(), ...details })
  .strict()
  .refine(pricingHolds, PRICING_RULE);
export type AcademyUpdateCourseInput = z.infer<typeof academyUpdateCourseInputSchema>;

export const academySetCourseStateInputSchema = z
  .object({
    courseId: z.string().guid(),
    to: z.enum(ACADEMY_COURSE_MOVES),
    revision: z.number().int().positive(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademySetCourseStateInput = z.infer<typeof academySetCourseStateInputSchema>;

export const academyWithdrawCoursePriceInputSchema = z
  .object({
    courseId: z.string().guid(),
    revision: z.number().int().positive(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademyWithdrawCoursePriceInput = z.infer<typeof academyWithdrawCoursePriceInputSchema>;

const isoInstant = z.string().datetime({ offset: true });

export const academyCourseSchema = z.object({
  id: z.string().guid(),
  slug: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  pricing: z.enum(ACADEMY_COURSE_PRICING),
  price: z.string().nullable(),
  priceAsset: z.string().nullable(),
  state: z.enum(ACADEMY_COURSE_STATES),
  revision: z.number().int().positive(),
  items: z.number().int().nonnegative(),
  createdBy: z.string().guid(),
  createdAt: isoInstant,
  updatedAt: isoInstant,
});
export type AcademyCourse = z.infer<typeof academyCourseSchema>;

export const ACADEMY_COURSE_EVENT_KINDS = [
  'created',
  'updated',
  'state',
  'outline',
  'lesson',
  'topics',
  'withdrawn',
  'price_withdrawn',
] as const;
export const academyCourseEventSchema = z.object({
  kind: z.enum(ACADEMY_COURSE_EVENT_KINDS),
  revision: z.number().int().positive(),
  fromState: z.enum(ACADEMY_COURSE_STATES).nullable(),
  toState: z.enum(ACADEMY_COURSE_STATES),
  actor: z.string().guid(),
  reason: z.string().nullable(),
  at: isoInstant,
});
export type AcademyCourseEvent = z.infer<typeof academyCourseEventSchema>;

export const ACADEMY_OUTLINE_ITEM_KINDS = ['lesson', 'video', 'file', 'quiz', 'assignment', 'discussion', 'link', 'subheader'] as const;
export type AcademyOutlineItemKind = (typeof ACADEMY_OUTLINE_ITEM_KINDS)[number];

const outlineItemInput = z
  .object({
    id: z.string().guid().optional(),
    kind: z.enum(ACADEMY_OUTLINE_ITEM_KINDS),
    title: z.string().trim().min(1).max(120),
    indent: z.number().int().min(0).max(2),
    url: z.string().max(2048).url().startsWith('https://').nullable(),
  })
  .strict()
  .refine((i) => (i.kind === 'link') === (i.url !== null), { message: 'a link item has an https address, and only a link has one' });

export const academySaveOutlineInputSchema = z
  .object({
    courseId: z.string().guid(),
    revision: z.number().int().positive(),
    sections: z
      .array(
        z
          .object({
            id: z.string().guid().optional(),
            title: z.string().trim().min(1).max(120),
            items: z.array(outlineItemInput).max(1000),
          })
          .strict(),
      )
      .max(1000),
  })
  .strict();
export type AcademySaveOutlineInput = z.infer<typeof academySaveOutlineInputSchema>;

export const academyOutlineItemSchema = z.object({
  id: z.string().guid(),
  kind: z.enum(ACADEMY_OUTLINE_ITEM_KINDS),
  title: z.string().min(1),
  indent: z.number().int().min(0).max(2),
  url: z.string().nullable(),
  lessonRevision: z.number().int().positive().nullable(),
  liveRevision: z.number().int().positive().nullable(),
});
export const academyOutlineSectionSchema = z.object({
  id: z.string().guid(),
  title: z.string().min(1),
  items: z.array(academyOutlineItemSchema),
});
export type AcademyOutlineSection = z.infer<typeof academyOutlineSectionSchema>;

export const academyOutlineLimitsSchema = z.object({
  maxSections: z.number().int().positive().nullable(),
  maxItems: z.number().int().positive().nullable(),
});

export const academyTopicSchema = z.object({
  id: z.string().guid(),
  slug: z.string().min(1),
  name: z.string().min(1),
  createdAt: isoInstant,
});
export type AcademyTopic = z.infer<typeof academyTopicSchema>;

export const academyCourseDetailSchema = z.object({
  course: academyCourseSchema,
  topics: z.array(academyTopicSchema),
  outline: z.array(academyOutlineSectionSchema),
  limits: academyOutlineLimitsSchema,
  events: z.array(academyCourseEventSchema),
});
export type AcademyCourseDetail = z.infer<typeof academyCourseDetailSchema>;

export const academyCourseListInputSchema = z
  .object({ state: z.enum(ACADEMY_COURSE_STATES).optional(), limit: z.number().int().positive().max(500).optional() })
  .strict();
export type AcademyCourseListInput = z.infer<typeof academyCourseListInputSchema>;

export const academyCourseListSchema = z.object({
  courses: z.array(academyCourseSchema),
  counts: z.object(
    Object.fromEntries(ACADEMY_COURSE_STATES.map((s) => [s, z.number().int().nonnegative()])) as {
      [K in AcademyCourseState]: z.ZodNumber;
    },
  ),
});
export type AcademyCourseList = z.infer<typeof academyCourseListSchema>;

export const ACADEMY_LESSON_BLOCK_TYPES = ['text', 'image', 'audio', 'pdf', 'code'] as const;
export type AcademyLessonBlockType = (typeof ACADEMY_LESSON_BLOCK_TYPES)[number];
export const ACADEMY_ITEMS_WITHOUT_LESSON = ['subheader', 'link'] as const;

const httpsUrl = z.string().max(2048).url().startsWith('https://');
const caption = z.string().trim().min(1).max(200);
export const academyLessonBlockSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), markdown: z.string().trim().min(1).max(20_000) }).strict(),
  z.object({ type: z.literal('image'), url: httpsUrl, alt: caption }).strict(),
  z.object({ type: z.literal('audio'), url: httpsUrl, title: caption }).strict(),
  z.object({ type: z.literal('pdf'), url: httpsUrl, title: caption }).strict(),
  z.object({ type: z.literal('code'), language: z.string().regex(/^[a-z0-9+#-]{1,20}$/), source: z.string().min(1).max(20_000) }).strict(),
]);
export type AcademyLessonBlock = z.infer<typeof academyLessonBlockSchema>;
export const academyLessonBlocksSchema = z.array(academyLessonBlockSchema).min(1).max(200);

export const academySaveLessonInputSchema = z
  .object({ itemId: z.string().guid(), revision: z.number().int().nonnegative(), blocks: academyLessonBlocksSchema })
  .strict();
export type AcademySaveLessonInput = z.infer<typeof academySaveLessonInputSchema>;

export const academyRevertLessonInputSchema = z
  .object({ itemId: z.string().guid(), revision: z.number().int().positive(), toRevision: z.number().int().positive() })
  .strict();
export type AcademyRevertLessonInput = z.infer<typeof academyRevertLessonInputSchema>;

export const academyPublishLessonInputSchema = z
  .object({
    itemId: z.string().guid(),
    lessonRevision: z.number().int().positive(),
    courseRevision: z.number().int().positive(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademyPublishLessonInput = z.infer<typeof academyPublishLessonInputSchema>;

export const academyWithdrawLessonInputSchema = z
  .object({ itemId: z.string().guid(), courseRevision: z.number().int().positive(), reason: z.string().trim().min(1).max(500) })
  .strict();
export type AcademyWithdrawLessonInput = z.infer<typeof academyWithdrawLessonInputSchema>;

export const academyDuplicateItemInputSchema = z
  .object({ itemId: z.string().guid(), courseRevision: z.number().int().positive() })
  .strict();
export type AcademyDuplicateItemInput = z.infer<typeof academyDuplicateItemInputSchema>;

export const academyDuplicateCourseInputSchema = z
  .object({
    courseId: z.string().guid(),
    slug: academyCourseSlugSchema,
    title: details.title,
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademyDuplicateCourseInput = z.infer<typeof academyDuplicateCourseInputSchema>;

export const ACADEMY_LESSON_SOURCES = ['saved', 'reverted', 'duplicated', 'imported', 'assisted'] as const;
export const academyLessonRevisionSchema = z.object({
  revision: z.number().int().positive(),
  source: z.enum(ACADEMY_LESSON_SOURCES),
  fromRevision: z.number().int().positive().nullable(),
  fromItemId: z.string().guid().nullable(),
  blocks: academyLessonBlocksSchema,
  actor: z.string().guid(),
  at: isoInstant,
});
export type AcademyLessonRevision = z.infer<typeof academyLessonRevisionSchema>;

export const academyLessonSchema = z.object({
  courseId: z.string().guid(),
  courseTitle: z.string().min(1),
  courseState: z.enum(ACADEMY_COURSE_STATES),
  courseRevision: z.number().int().positive(),
  item: academyOutlineItemSchema,
  revisions: z.array(academyLessonRevisionSchema),
  importMaxBytes: z.number().int().positive().nullable(),
  draft: z
    .object({
      basedOnRevision: z.number().int().nonnegative(),
      kind: z.literal('template'),
      blocks: academyLessonBlocksSchema,
      createdBy: z.string().guid(),
      createdAt: isoInstant,
    })
    .nullable(),
  featured: z.boolean(),
});
export type AcademyLesson = z.infer<typeof academyLessonSchema>;

export const ACADEMY_LESSON_FORMAT = 'intafaced.lesson.v1';
export const academyImportLessonInputSchema = z
  .object({ itemId: z.string().guid(), revision: z.number().int().nonnegative(), document: z.string().max(1_048_576) })
  .strict();
export type AcademyImportLessonInput = z.infer<typeof academyImportLessonInputSchema>;
export const academyImportProblemSchema = z.object({
  block: z.number().int().positive().nullable(),
  problem: z.string().min(1),
});
export const academyImportLessonResultSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('imported'), lesson: academyLessonSchema }),
  z.object({ outcome: z.literal('invalid'), problems: z.array(academyImportProblemSchema).min(1), lesson: academyLessonSchema }),
]);
export type AcademyImportLessonResult = z.infer<typeof academyImportLessonResultSchema>;

export const ACADEMY_ASSISTANT_PATHS = ['template', 'model'] as const;
export const academyAssistantDraftInputSchema = z
  .object({ itemId: z.string().guid(), revision: z.number().int().nonnegative(), path: z.enum(ACADEMY_ASSISTANT_PATHS) })
  .strict();
export type AcademyAssistantDraftInput = z.infer<typeof academyAssistantDraftInputSchema>;

export const academyDecideDraftInputSchema = z
  .object({
    itemId: z.string().guid(),
    basedOnRevision: z.number().int().nonnegative(),
    kind: z.literal('template'),
    decision: z.enum(['accept', 'discard']),
  })
  .strict();
export type AcademyDecideDraftInput = z.infer<typeof academyDecideDraftInputSchema>;

export const ACADEMY_MEDIA_KINDS = ['video', 'handout'] as const;
export type AcademyMediaKind = (typeof ACADEMY_MEDIA_KINDS)[number];
const mimeType = z.string().regex(/^[a-z]+\/[a-z0-9.+-]+$/);

export const academyUploadLimitsSchema = z.object({
  maxBytes: z.number().int().positive().nullable(),
  videoTypes: z.array(mimeType).nullable(),
  handoutTypes: z.array(mimeType).nullable(),
});
export type AcademyUploadLimits = z.infer<typeof academyUploadLimitsSchema>;

export const academyMediaSchema = z.object({
  id: z.string().guid(),
  kind: z.enum(ACADEMY_MEDIA_KINDS),
  fileName: z.string().min(1),
  contentType: mimeType,
  bytes: z.number().int().positive(),
  state: z.enum(['pending', 'ready', 'refused']),
  refusal: z.string().nullable(),
  createdAt: isoInstant,
  url: z.string().url().nullable(),
});
export type AcademyMedia = z.infer<typeof academyMediaSchema>;

export const academyItemCaptionSchema = z.object({
  language: z.string().min(2),
  label: z.string().min(1),
  format: z.enum(['srt', 'vtt']),
  cues: z.number().int().positive(),
  firstCue: z.string(),
});

export const academyItemMediaSchema = z.object({
  itemId: z.string().guid(),
  videoId: z.string().guid().nullable(),
  limits: academyUploadLimitsSchema,
  media: z.array(academyMediaSchema),
  captions: z.array(academyItemCaptionSchema),
});
export type AcademyItemMedia = z.infer<typeof academyItemMediaSchema>;

export const academyMediaIntentInputSchema = z
  .object({
    itemId: z.string().guid(),
    kind: z.enum(ACADEMY_MEDIA_KINDS),
    fileName: z.string().trim().min(1).max(200),
    contentType: mimeType,
    bytes: z.number().int().positive(),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  })
  .strict();
export type AcademyMediaIntentInput = z.infer<typeof academyMediaIntentInputSchema>;
export const academyMediaIntentSchema = z.object({
  media: academyMediaSchema,
  uploadUrl: z.string().url().nullable(),
});
export type AcademyMediaIntent = z.infer<typeof academyMediaIntentSchema>;

export const academyConfirmMediaInputSchema = z.object({ mediaId: z.string().guid() }).strict();

export const academySetItemCaptionsInputSchema = z
  .object({
    itemId: z.string().guid(),
    language: z.string().regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$/),
    label: z.string().trim().min(1).max(60),
    format: z.enum(['srt', 'vtt']),
    text: z.string().max(524_288),
  })
  .strict();
export type AcademySetItemCaptionsInput = z.infer<typeof academySetItemCaptionsInputSchema>;
export const academySetItemCaptionsResultSchema = z.discriminatedUnion('outcome', [
  z.object({ outcome: z.literal('saved'), media: academyItemMediaSchema }),
  z.object({ outcome: z.literal('invalid'), problem: z.string().min(1), media: academyItemMediaSchema }),
]);

export const academyFeaturedSlotSchema = z.object({
  curriculum: z.object({ slug: z.string().min(1), title: z.string().min(1) }).nullable(),
  lesson: z
    .object({
      itemId: z.string().guid(),
      title: z.string().min(1),
      courseId: z.string().guid(),
      courseTitle: z.string().min(1),
      courseState: z.enum(ACADEMY_COURSE_STATES),
      liveRevision: z.number().int().positive(),
    })
    .nullable(),
  reason: z.string().nullable(),
  chosenBy: z.string().guid().nullable(),
  chosenAt: isoInstant.nullable(),
});
export type AcademyFeaturedSlot = z.infer<typeof academyFeaturedSlotSchema>;

export const academyTopicListSchema = z.object({
  topics: z.array(academyTopicSchema),
  limit: z.number().int().positive(),
});
export type AcademyTopicList = z.infer<typeof academyTopicListSchema>;

export const academyFeatureLessonInputSchema = z.object({ itemId: z.string().guid(), reason: z.string().trim().min(1).max(500) }).strict();
export type AcademyFeatureLessonInput = z.infer<typeof academyFeatureLessonInputSchema>;

export const academyClearFeaturedInputSchema = z.object({ reason: z.string().trim().min(1).max(500) }).strict();

export const academyCreateTopicInputSchema = z.object({ slug: academyCourseSlugSchema, name: z.string().trim().min(1).max(60) }).strict();
export type AcademyCreateTopicInput = z.infer<typeof academyCreateTopicInputSchema>;

export const academySetCourseTopicsInputSchema = z
  .object({
    courseId: z.string().guid(),
    revision: z.number().int().positive(),
    topicIds: z.array(z.string().guid()).max(20),
  })
  .strict()
  .refine((t) => new Set(t.topicIds).size === t.topicIds.length, { message: 'a topic is named once' });
export type AcademySetCourseTopicsInput = z.infer<typeof academySetCourseTopicsInputSchema>;

export const ACADEMY_LEARNER_ITEM_LOCKS = ['enrol', 'enrolment_closed', 'not_released', 'scheduled'] as const;
export type AcademyLearnerItemLock = (typeof ACADEMY_LEARNER_ITEM_LOCKS)[number];
export const academyCourseLearnerViewSchema = z.object({
  slug: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  pricing: z.enum(ACADEMY_COURSE_PRICING),
  price: z.string().nullable(),
  priceAsset: z.string().nullable(),
  state: z.enum(ACADEMY_COURSE_STATES),
  pacing: z.enum(ACADEMY_COURSE_PACING).nullable(),
  sections: z.array(
    z.object({
      title: z.string().min(1),
      release: z
        .object({
          at: isoInstant.nullable(),
          afterEnrolmentDays: z.number().int().positive().nullable(),
          open: z.boolean(),
        })
        .nullable(),
      items: z.array(
        z.object({
          id: z.string().guid(),
          kind: z.enum(ACADEMY_OUTLINE_ITEM_KINDS),
          title: z.string().min(1),
          indent: z.number().int().min(0).max(2),
          lock: z.enum(ACADEMY_LEARNER_ITEM_LOCKS).nullable(),
        }),
      ),
    }),
  ),
});
export type AcademyCourseLearnerView = z.infer<typeof academyCourseLearnerViewSchema>;

export const academyPrivateLinkKeySchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const academyPrivateLinkSchema = z.object({
  id: z.string().guid(),
  reason: z.string().min(1),
  createdBy: z.string().guid(),
  createdAt: isoInstant,
  revokedBy: z.string().guid().nullable(),
  revokedAt: isoInstant.nullable(),
  revokeReason: z.string().nullable(),
});
export type AcademyPrivateLink = z.infer<typeof academyPrivateLinkSchema>;
export const academyPrivateLinkListSchema = z.array(academyPrivateLinkSchema);

export const academyCourseIdInputSchema = z.object({ courseId: z.string().guid() }).strict();

export const academyCreatePrivateLinkInputSchema = z
  .object({ courseId: z.string().guid(), reason: z.string().trim().min(1).max(500) })
  .strict();
export type AcademyCreatePrivateLinkInput = z.infer<typeof academyCreatePrivateLinkInputSchema>;
export const academyCreatedPrivateLinkSchema = z.object({
  link: academyPrivateLinkSchema,
  key: academyPrivateLinkKeySchema,
  path: z.string().startsWith('/academy/learning/course/'),
});
export type AcademyCreatedPrivateLink = z.infer<typeof academyCreatedPrivateLinkSchema>;

export const academyRevokePrivateLinkInputSchema = z
  .object({ linkId: z.string().guid(), reason: z.string().trim().min(1).max(500) })
  .strict();
export type AcademyRevokePrivateLinkInput = z.infer<typeof academyRevokePrivateLinkInputSchema>;

export const academyCourseByLinkInputSchema = z.object({ slug: z.string().min(1).max(120), key: z.string().min(1).max(200) }).strict();
export type AcademyCourseByLinkInput = z.infer<typeof academyCourseByLinkInputSchema>;

export const academyPublishedCoursesInputSchema = z.object({ limit: z.number().int().positive().max(200) }).strict();
export const academyPublishedCourseCardSchema = z.object({
  slug: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().nullable(),
  thumbnailUrl: z.string().nullable(),
  pricing: z.enum(ACADEMY_COURSE_PRICING),
  price: z.string().nullable(),
  priceAsset: z.string().nullable(),
  items: z.number().int().nonnegative(),
});
export type AcademyPublishedCourseCard = z.infer<typeof academyPublishedCourseCardSchema>;
export const academyPublishedCourseListSchema = z.array(academyPublishedCourseCardSchema);

export const academyAuthoredCourseInputSchema = z.object({ slug: z.string().min(1).max(120) }).strict();

export const academyLeaveAuthoredCourseInputSchema = z.object({ slug: z.string().min(1).max(120), enrolledAt: isoInstant }).strict();
export type AcademyLeaveAuthoredCourseInput = z.infer<typeof academyLeaveAuthoredCourseInputSchema>;

export const ACADEMY_ANSWER_MODES = ['off', 'optional', 'required'] as const;
export type AcademyAnswerMode = (typeof ACADEMY_ANSWER_MODES)[number];
export const ACADEMY_SUBMISSION_STATES = ['draft', 'submitted', 'pending_review', 'graded', 'returned', 'withdrawn'] as const;
export type AcademySubmissionState = (typeof ACADEMY_SUBMISSION_STATES)[number];
export const ACADEMY_POINTS = /^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/;
export const academyPointsSchema = z
  .string()
  .regex(ACADEMY_POINTS)
  .refine((v) => /[1-9]/.test(v), { message: 'points are more than zero' });

const assignmentBrief = {
  instructions: z.string().trim().min(1).max(10_000),
  points: academyPointsSchema,
  dueAt: isoInstant.nullable(),
  text: z.enum(ACADEMY_ANSWER_MODES),
  file: z.enum(ACADEMY_ANSWER_MODES),
};

export const ACADEMY_RUBRIC_LEVEL = /^(?:0|[1-9]\d{0,5})(?:\.\d{1,2})?$/;
export const ACADEMY_RUBRIC_MAX_CRITERIA = 20;
export const ACADEMY_REVIEW_MAX_PEERS = 20;
const rubricLevel = z.string().regex(ACADEMY_RUBRIC_LEVEL);
const ascending = (levels: readonly string[]) =>
  !levels.every((level) => ACADEMY_RUBRIC_LEVEL.test(level)) ||
  levels.every((level, i) => i === 0 || decimalCompare(levels[i - 1]!, level) < 0);
const levelHundredths = (level: string) => {
  const [whole, fraction = ''] = level.split('.');
  return BigInt(whole!) * 100n + BigInt(`${fraction}00`.slice(0, 2));
};
export function decimalCompare(a: string, b: string): number {
  const left = levelHundredths(a);
  const right = levelHundredths(b);
  return left === right ? 0 : left < right ? -1 : 1;
}
export const academyRubricCriterionSchema = z
  .object({ name: z.string().trim().min(1).max(120), levels: z.array(rubricLevel).min(2).max(10) })
  .strict()
  .refine((c) => ascending(c.levels), { message: 'levels go up, with no two alike', path: ['levels'] });
export type AcademyRubricCriterion = z.infer<typeof academyRubricCriterionSchema>;
export const academyRubricSchema = z.object({
  id: z.string().guid(),
  criteria: z.array(academyRubricCriterionSchema).min(1).max(ACADEMY_RUBRIC_MAX_CRITERIA),
});
export type AcademyRubric = z.infer<typeof academyRubricSchema>;

export const academyReviewStepsSchema = z.object({
  revision: z.number().int().nonnegative(),
  peer: z.boolean(),
  peerCount: z.number().int().min(1).max(ACADEMY_REVIEW_MAX_PEERS).nullable(),
  self: z.boolean(),
  rubric: academyRubricSchema.nullable(),
  authorsShortOfReviews: z.number().int().nonnegative(),
  reviewersWaiting: z.number().int().nonnegative(),
});
export type AcademyReviewSteps = z.infer<typeof academyReviewStepsSchema>;

export const academyAdminAssignmentSchema = z.object({
  itemId: z.string().guid(),
  courseId: z.string().guid(),
  title: z.string().min(1),
  revision: z.number().int().nonnegative(),
  brief: z.object(assignmentBrief).nullable(),
  savedBy: z.string().guid().nullable(),
  savedAt: isoInstant.nullable(),
  withdrawnAt: isoInstant.nullable(),
  withdrawReason: z.string().nullable(),
  learnersHandedIn: z.number().int().nonnegative(),
  review: academyReviewStepsSchema.nullable(),
});
export type AcademyAdminAssignment = z.infer<typeof academyAdminAssignmentSchema>;

export const academySaveAssignmentInputSchema = z
  .object({ itemId: z.string().guid(), revision: z.number().int().nonnegative(), ...assignmentBrief })
  .strict()
  .refine((v) => v.text !== 'off' || v.file !== 'off', { message: 'a learner hands in text, a file or both', path: ['text'] });
export type AcademySaveAssignmentInput = z.infer<typeof academySaveAssignmentInputSchema>;

export const academyWithdrawAssignmentInputSchema = z
  .object({ itemId: z.string().guid(), reason: z.string().trim().min(1).max(500) })
  .strict();
export type AcademyWithdrawAssignmentInput = z.infer<typeof academyWithdrawAssignmentInputSchema>;

export const academySubmissionFileSchema = z.object({
  id: z.string().guid(),
  fileName: z.string().min(1),
  contentType: z.string().min(1),
  bytes: z.number().int().positive(),
});
export type AcademySubmissionFile = z.infer<typeof academySubmissionFileSchema>;

export const academySubmissionSchema = z.object({
  version: z.number().int().positive(),
  state: z.enum(ACADEMY_SUBMISSION_STATES),
  text: z.string().nullable(),
  file: academySubmissionFileSchema.nullable(),
  submittedAt: isoInstant,
  late: z.boolean(),
});
export type AcademySubmission = z.infer<typeof academySubmissionSchema>;

export const academyLearnerGradeSchema = z.object({
  version: z.number().int().positive(),
  n: z.number().int().positive(),
  score: z.string(),
  points: z.string(),
  entered: z.string().nullable(),
  comment: z.string().nullable(),
  gradedAt: isoInstant,
  readAt: isoInstant.nullable(),
});
export type AcademyLearnerGrade = z.infer<typeof academyLearnerGradeSchema>;

export const academyAssignmentInputSchema = z.object({ itemId: z.string().guid() }).strict();
export const academyAssignmentViewSchema = z.object({
  itemId: z.string().guid(),
  courseSlug: z.string().min(1),
  courseTitle: z.string().min(1),
  title: z.string().min(1),
  ...assignmentBrief,
  latePolicy: academyLatePolicySchema.nullable(),
  fileLimits: z.object({ maxBytes: z.number().int().positive().nullable(), types: z.array(z.string()).nullable() }),
  withdrawnAt: isoInstant.nullable(),
  submissions: z.array(academySubmissionSchema),
  grade: academyLearnerGradeSchema.nullable(),
  nextVersion: z.number().int().positive(),
  extension: z.object({ dueAt: isoInstant, reason: z.string().min(1) }).nullable(),
});
export type AcademyAssignmentView = z.infer<typeof academyAssignmentViewSchema>;

export const ACADEMY_ASSIGNMENT_FILE_INLINE_MAX_BYTES = 786_432;

export const academyUploadAssignmentFileInputSchema = z
  .object({
    itemId: z.string().guid(),
    fileName: z.string().trim().min(1).max(200),
    contentType: z.string().trim().min(1).max(100),
    contentBase64: z
      .string()
      .min(1)
      .max(Math.ceil(ACADEMY_ASSIGNMENT_FILE_INLINE_MAX_BYTES / 3) * 4),
  })
  .strict();
export type AcademyUploadAssignmentFileInput = z.infer<typeof academyUploadAssignmentFileInputSchema>;

export const academySubmitAssignmentInputSchema = z
  .object({
    itemId: z.string().guid(),
    version: z.number().int().positive(),
    text: z.string().max(20_000).nullable(),
    fileId: z.string().guid().nullable(),
  })
  .strict();
export type AcademySubmitAssignmentInput = z.infer<typeof academySubmitAssignmentInputSchema>;

export const academySaveReviewStepsInputSchema = z
  .object({
    itemId: z.string().guid(),
    revision: z.number().int().nonnegative(),
    peer: z.boolean(),
    peerCount: z.number().int().min(1).max(ACADEMY_REVIEW_MAX_PEERS).nullable(),
    self: z.boolean(),
    criteria: z.array(academyRubricCriterionSchema).max(ACADEMY_RUBRIC_MAX_CRITERIA),
  })
  .strict();
export type AcademySaveReviewStepsInput = z.infer<typeof academySaveReviewStepsInputSchema>;

export const ACADEMY_REVIEW_STAGES = ['off', 'hand_in_first', 'peer', 'waiting', 'self', 'done'] as const;
export type AcademyReviewStage = (typeof ACADEMY_REVIEW_STAGES)[number];

export const academyReviewTaskSchema = z.object({
  id: z.string().guid(),
  kind: z.enum(['peer', 'self']),
  ordinal: z.number().int().positive().nullable(),
  text: z.string().nullable(),
  file: z.object({ fileName: z.string().min(1).nullable(), contentType: z.string().min(1), bytes: z.number().int().positive() }).nullable(),
  criteria: z.array(academyRubricCriterionSchema).min(1),
});
export type AcademyReviewTask = z.infer<typeof academyReviewTaskSchema>;

export const academyReviewStateSchema = z.object({
  itemId: z.string().guid(),
  stage: z.enum(ACADEMY_REVIEW_STAGES),
  peer: z.boolean(),
  peerCount: z.number().int().positive().nullable(),
  self: z.boolean(),
  peerDone: z.number().int().nonnegative(),
  selfDone: z.boolean(),
  task: academyReviewTaskSchema.nullable(),
});
export type AcademyReviewState = z.infer<typeof academyReviewStateSchema>;

export const academyPeerReviewInputSchema = z.object({ itemId: z.string().guid() }).strict();

export const academyPeerReviewFileInputSchema = z.object({ itemId: z.string().guid(), taskId: z.string().guid() }).strict();
export const academyPeerReviewFileSchema = z.object({
  contentType: z.string().min(1),
  bytes: z.number().int().positive(),
  contentBase64: z.string().min(1),
});
export type AcademyPeerReviewFile = z.infer<typeof academyPeerReviewFileSchema>;

export const academySubmitPeerReviewInputSchema = z
  .object({
    itemId: z.string().guid(),
    taskId: z.string().guid(),
    marks: z.array(rubricLevel).min(1).max(ACADEMY_RUBRIC_MAX_CRITERIA),
  })
  .strict();
export type AcademySubmitPeerReviewInput = z.infer<typeof academySubmitPeerReviewInputSchema>;

export const ACADEMY_SCORE = ACADEMY_POINTS;
export const academyGradingQueueInputSchema = z.object({ itemId: z.string().guid() }).strict();
export const academyGradingRowSchema = z.object({
  submissionId: z.string().guid(),
  alias: z.number().int().positive(),
  version: z.number().int().positive(),
  submittedAt: isoInstant,
  late: z.boolean(),
  text: z.string().nullable(),
  file: z.object({ fileName: z.string().min(1), contentType: z.string().min(1), bytes: z.number().int().positive() }).nullable(),
  peerReviews: z.object({ received: z.number().int().nonnegative(), meanTotal: z.string().nullable() }),
  grade: z
    .object({ score: z.string(), comment: z.string().nullable(), gradedAt: isoInstant, overrides: z.number().int().nonnegative() })
    .nullable(),
  nextN: z.number().int().positive(),
  lease: z.object({ mine: z.boolean(), expiresAt: isoInstant }).nullable(),
});
export type AcademyGradingRow = z.infer<typeof academyGradingRowSchema>;
export const academyGradingQueueSchema = z.object({
  itemId: z.string().guid(),
  courseId: z.string().guid(),
  title: z.string().min(1),
  points: z.string(),
  leaseSeconds: z.number().int().positive().nullable(),
  rows: z.array(academyGradingRowSchema),
});
export type AcademyGradingQueue = z.infer<typeof academyGradingQueueSchema>;

export const academyOpenGradingInputSchema = z.object({ itemId: z.string().guid(), submissionId: z.string().guid() }).strict();
export type AcademyOpenGradingInput = z.infer<typeof academyOpenGradingInputSchema>;

export const academyGradeSubmissionInputSchema = z
  .object({
    itemId: z.string().guid(),
    submissionId: z.string().guid(),
    n: z.number().int().positive(),
    score: z.string().regex(ACADEMY_SCORE),
    comment: z.string().trim().max(5000).nullable(),
    reason: z.string().trim().min(1).max(500).nullable(),
  })
  .strict();
export type AcademyGradeSubmissionInput = z.infer<typeof academyGradeSubmissionInputSchema>;

export const ACADEMY_BULK_GRADE_FILE_MAX_CHARS = 262_144;
export const academyBulkGradeInputSchema = z
  .object({
    itemId: z.string().guid(),
    fileName: z.string().trim().min(1).max(200),
    csv: z.string().min(1).max(ACADEMY_BULK_GRADE_FILE_MAX_CHARS),
  })
  .strict();
export type AcademyBulkGradeInput = z.infer<typeof academyBulkGradeInputSchema>;
export const academyBulkGradeResultSchema = z.object({
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  fileName: z.string().min(1),
  at: isoInstant,
  repeated: z.boolean(),
  changed: z.number().int().nonnegative(),
  applied: z.array(z.object({ line: z.number().int().positive(), alias: z.number().int().positive(), score: z.string() })),
  rejected: z.array(
    z.object({
      line: z.number().int().positive(),
      alias: z.number().int().positive().nullable(),
      code: z.string().min(1),
      message: z.string().min(1),
    }),
  ),
  queue: academyGradingQueueSchema,
});
export type AcademyBulkGradeResult = z.infer<typeof academyBulkGradeResultSchema>;

export const academyMarkFeedbackReadInputSchema = z
  .object({ itemId: z.string().guid(), version: z.number().int().positive(), n: z.number().int().positive() })
  .strict();
export type AcademyMarkFeedbackReadInput = z.infer<typeof academyMarkFeedbackReadInputSchema>;
