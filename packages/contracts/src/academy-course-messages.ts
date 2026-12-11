import { z } from 'zod';
import { academyCourseSlugSchema } from './academy-courses.js';

export const ACADEMY_COURSE_MESSAGE_SENDERS = ['learner', 'staff'] as const;
export const ACADEMY_COURSE_MESSAGES_LIST_MAX = 200;

const requestId = z.string().trim().min(1).max(200);
const body = z.string().trim().min(1).max(20_000);

export const academyCourseMessageSchema = z.object({
  id: z.string().guid(),
  from: z.enum(ACADEMY_COURSE_MESSAGE_SENDERS),
  body: z.string(),
  sentAt: z.iso.datetime({ offset: true }),
});
export type AcademyCourseMessage = z.infer<typeof academyCourseMessageSchema>;

export const academyCourseConversationSummarySchema = z.object({
  id: z.string().guid(),
  courseSlug: z.string(),
  courseTitle: z.string(),
  lastMessageAt: z.iso.datetime({ offset: true }),
  unread: z.boolean(),
});
export type AcademyCourseConversationSummary = z.infer<typeof academyCourseConversationSummarySchema>;

export const academyCourseConversationSchema = academyCourseConversationSummarySchema.extend({
  earlier: z.boolean(),
  messages: z.array(academyCourseMessageSchema),
});
export type AcademyCourseConversation = z.infer<typeof academyCourseConversationSchema>;

export const academyMailCopySchema = z.object({ state: z.literal('not_connected'), code: z.literal('vendor.email') });

export const academySendCourseMessageInputSchema = z
  .object({ courseSlug: academyCourseSlugSchema, body, clientRequestId: requestId })
  .strict();
export type AcademySendCourseMessageInput = z.infer<typeof academySendCourseMessageInputSchema>;

export const academySendCourseMessageResultSchema = z.object({
  conversationId: z.string().guid(),
  message: academyCourseMessageSchema,
  mailCopy: academyMailCopySchema,
});
export type AcademySendCourseMessageResult = z.infer<typeof academySendCourseMessageResultSchema>;

export const academyCourseConversationsInputSchema = z
  .object({ limit: z.number().int().min(1).max(ACADEMY_COURSE_MESSAGES_LIST_MAX) })
  .strict();
export const academyCourseConversationInputSchema = z
  .object({ conversationId: z.string().guid(), limit: z.number().int().min(1).max(ACADEMY_COURSE_MESSAGES_LIST_MAX) })
  .strict();

export const academyStaffConversationSummarySchema = z.object({
  id: z.string().guid(),
  courseId: z.string().guid(),
  courseSlug: z.string(),
  courseTitle: z.string(),
  learnerId: z.string().guid(),
  lastMessageAt: z.coerce.date(),
  staffUnread: z.boolean(),
});
export type AcademyStaffConversationSummary = z.infer<typeof academyStaffConversationSummarySchema>;

export const academyStaffConversationSchema = academyStaffConversationSummarySchema.extend({
  earlier: z.boolean(),
  messages: z.array(academyCourseMessageSchema.extend({ senderId: z.string().guid() })),
});
export type AcademyStaffConversation = z.infer<typeof academyStaffConversationSchema>;

export const academyReplyCourseMessageInputSchema = z
  .object({ conversationId: z.string().guid(), body, clientRequestId: requestId })
  .strict();
export type AcademyReplyCourseMessageInput = z.infer<typeof academyReplyCourseMessageInputSchema>;
