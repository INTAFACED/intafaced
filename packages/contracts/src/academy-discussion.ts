import { z } from 'zod';
import { ACADEMY_COURSE_SLUG, academyCourseSlugSchema } from './academy-courses.js';

export const ACADEMY_DISCUSSION_GENERAL_TOPIC = 'general';
export const ACADEMY_DISCUSSION_POST_KINDS = ['question', 'discussion'] as const;
export type AcademyDiscussionPostKind = (typeof ACADEMY_DISCUSSION_POST_KINDS)[number];
export const ACADEMY_DISCUSSION_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/gif'] as const;
export const ACADEMY_DISCUSSION_IMAGE_MAX_BYTES = 524_288;
export const ACADEMY_DISCUSSION_LIST_MAX = 200;

export const academyDiscussionTopicSlugSchema = z.string().min(3).max(48).regex(ACADEMY_COURSE_SLUG);
const requestId = z.string().trim().min(1).max(200);
const body = z.string().trim().min(1).max(20_000);

export const academySaveDiscussionTopicInputSchema = z
  .object({
    courseId: z.string().guid(),
    slug: academyDiscussionTopicSlugSchema.refine((s) => s !== ACADEMY_DISCUSSION_GENERAL_TOPIC, {
      message: 'General is every course’s default topic and is not saved',
    }),
    title: z.string().trim().min(1).max(120),
    pinned: z.boolean(),
    position: z.number().int().min(0).max(10_000),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type AcademySaveDiscussionTopicInput = z.infer<typeof academySaveDiscussionTopicInputSchema>;

export const academyDiscussionTopicSchema = z.object({
  slug: z.string(),
  title: z.string(),
  pinned: z.boolean(),
  position: z.number().int().nonnegative(),
  general: z.boolean(),
  posts: z.number().int().nonnegative(),
});
export type AcademyDiscussionTopic = z.infer<typeof academyDiscussionTopicSchema>;

export const academyDiscussionCourseSchema = z.object({ courseId: z.string().guid(), slug: z.string(), title: z.string() });
export type AcademyDiscussionCourse = z.infer<typeof academyDiscussionCourseSchema>;

export const academyDiscussionTopicsSchema = z.object({
  course: academyDiscussionCourseSchema,
  topics: z.array(academyDiscussionTopicSchema),
});
export type AcademyDiscussionTopics = z.infer<typeof academyDiscussionTopicsSchema>;

export const academyDiscussionAuthorSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('you'), anonymous: z.boolean() }),
  z.object({ kind: z.literal('learner'), label: z.string() }),
  z.object({ kind: z.literal('anonymous') }),
]);
export type AcademyDiscussionAuthor = z.infer<typeof academyDiscussionAuthorSchema>;

export const academyDiscussionImageSchema = z.object({ contentType: z.enum(ACADEMY_DISCUSSION_IMAGE_TYPES), base64: z.string() });
export type AcademyDiscussionImage = z.infer<typeof academyDiscussionImageSchema>;

export const academyDiscussionPostSchema = z.object({
  id: z.string().guid(),
  topicSlug: z.string(),
  kind: z.enum(ACADEMY_DISCUSSION_POST_KINDS),
  title: z.string(),
  body: z.string(),
  author: academyDiscussionAuthorSchema,
  createdAt: z.iso.datetime({ offset: true }),
  replies: z.number().int().nonnegative(),
  likes: z.number().int().nonnegative(),
  liked: z.boolean(),
  following: z.boolean(),
  acceptedReplyId: z.string().guid().nullable(),
  hasImage: z.boolean(),
});
export type AcademyDiscussionPost = z.infer<typeof academyDiscussionPostSchema>;

export const academyDiscussionReplySchema = z.object({
  id: z.string().guid(),
  body: z.string(),
  author: academyDiscussionAuthorSchema,
  createdAt: z.iso.datetime({ offset: true }),
  likes: z.number().int().nonnegative(),
  liked: z.boolean(),
  accepted: z.boolean(),
});
export type AcademyDiscussionReply = z.infer<typeof academyDiscussionReplySchema>;

export const academyDiscussionThreadSchema = z.object({
  course: academyDiscussionCourseSchema,
  post: academyDiscussionPostSchema,
  replies: z.array(academyDiscussionReplySchema),
  canAccept: z.boolean(),
});
export type AcademyDiscussionThread = z.infer<typeof academyDiscussionThreadSchema>;

export const academyDiscussionCoursesInputSchema = z.object({ limit: z.number().int().min(1).max(ACADEMY_DISCUSSION_LIST_MAX) }).strict();
export const academyDiscussionTopicsInputSchema = z.object({ courseSlug: academyCourseSlugSchema }).strict();
export const academyDiscussionPostsInputSchema = z
  .object({
    courseSlug: academyCourseSlugSchema,
    topicSlug: academyDiscussionTopicSlugSchema,
    limit: z.number().int().min(1).max(ACADEMY_DISCUSSION_LIST_MAX),
  })
  .strict();
export const academyDiscussionThreadInputSchema = z
  .object({ postId: z.string().guid(), limit: z.number().int().min(1).max(ACADEMY_DISCUSSION_LIST_MAX) })
  .strict();
export const academyDiscussionPostImageInputSchema = z.object({ postId: z.string().guid() }).strict();

export const academyCreateDiscussionPostInputSchema = z
  .object({
    courseSlug: academyCourseSlugSchema,
    topicSlug: academyDiscussionTopicSlugSchema,
    kind: z.enum(ACADEMY_DISCUSSION_POST_KINDS),
    title: z.string().trim().min(1).max(200),
    body,
    anonymous: z.boolean(),
    image: z
      .object({
        contentType: z.string().min(1).max(200),
        base64: z
          .string()
          .min(1)
          .max(Math.ceil(ACADEMY_DISCUSSION_IMAGE_MAX_BYTES / 3) * 4),
      })
      .strict()
      .nullable(),
    clientRequestId: requestId,
  })
  .strict();
export type AcademyCreateDiscussionPostInput = z.infer<typeof academyCreateDiscussionPostInputSchema>;

export const academyReplyDiscussionPostInputSchema = z
  .object({ postId: z.string().guid(), body, anonymous: z.boolean(), clientRequestId: requestId })
  .strict();
export type AcademyReplyDiscussionPostInput = z.infer<typeof academyReplyDiscussionPostInputSchema>;

export const academyAcceptDiscussionReplyInputSchema = z.object({ postId: z.string().guid(), replyId: z.string().guid() }).strict();

export const academyDiscussionToggleInputSchema = z.object({ postId: z.string().guid(), on: z.boolean() }).strict();
export const academyDiscussionFollowResultSchema = z.object({ postId: z.string().guid(), on: z.boolean() });
export const academyDiscussionLikeResultSchema = z.object({
  postId: z.string().guid(),
  on: z.boolean(),
  likes: z.number().int().nonnegative(),
});
export const academyDiscussionAcceptResultSchema = z.object({ postId: z.string().guid(), acceptedReplyId: z.string().guid() });

const staffEntry = z.object({
  id: z.string().guid(),
  authorId: z.string().guid(),
  anonymous: z.boolean(),
  body: z.string(),
  createdAt: z.coerce.date(),
});
export const academyStaffDiscussionThreadSchema = z.object({
  post: staffEntry.extend({
    courseId: z.string().guid(),
    topicSlug: z.string(),
    kind: z.enum(ACADEMY_DISCUSSION_POST_KINDS),
    title: z.string(),
  }),
  replies: z.array(staffEntry),
});
export type AcademyStaffDiscussionThread = z.infer<typeof academyStaffDiscussionThreadSchema>;
