import { z } from 'zod';
import { accountStateSchema } from './identity.js';
import { supportTicketCategorySchema } from './support-categories.js';
import { supportCreateFormSchema } from './support-forms.js';
import { SUPPORT_HEADERS_TOO_LONG, SUPPORT_MESSAGE_HEADERS_MAX } from './support-categories.js';

export const supportTicketStatusSchema = z.enum(['open', 'pending', 'on_hold', 'resolved', 'closed']);
export type SupportTicketStatus = z.infer<typeof supportTicketStatusSchema>;

export {
  SUPPORT_CATEGORY_ROUTES,
  SUPPORT_CATEGORY_UNKNOWN,
  SUPPORT_FRAUD_REPORT_KEY_REQUIRED,
  SUPPORT_FRAUD_ROUTE_MISSING,
  SUPPORT_FRAUD_ROUTE_UNSET,
  SUPPORT_CATEGORY_GUIDED,
  SUPPORT_GUIDED_CATEGORIES,
  supportCategoriesSchema,
  supportTicketCategorySchema,
  type SupportCategories,
  type SupportTicketCategory,
} from './support-categories.js';

export { SUPPORT_HEADERS_TOO_LONG, SUPPORT_MESSAGE_HEADERS_MAX };

export const SUPPORT_CUSTOMER_STATUSES = ['awaiting_reply', 'open', 'solved'] as const;
export const supportCustomerStatusSchema = z.enum(SUPPORT_CUSTOMER_STATUSES);

export const supportTicketSchema = z.object({
  id: z.string().guid(),
  userId: z.string().guid(),
  category: supportTicketCategorySchema,
  subject: z.string().min(1).max(200),
  body: z.string().min(1).max(10_000),
  messageHeaders: z.string().min(1).max(SUPPORT_MESSAGE_HEADERS_MAX, { message: SUPPORT_HEADERS_TOO_LONG }).nullable().optional(),
  status: supportTicketStatusSchema,
  assigneeId: z.string().guid().nullable(),
  mergedInto: z.string().guid().nullable().optional(),
  customerStatus: supportCustomerStatusSchema.optional(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type SupportTicket = z.infer<typeof supportTicketSchema>;

export const supportCommentSchema = z.object({
  id: z.string().guid(),
  ticketId: z.string().guid(),
  authorId: z.string().guid(),
  authorRole: z.enum(['user', 'operator']),
  visibility: z.enum(['public', 'internal']),
  body: z.string().min(1).max(10_000),
  createdAt: z.string().datetime(),
});
export type SupportComment = z.infer<typeof supportCommentSchema>;

export const createTicketInputSchema = z.object({
  category: supportTicketCategorySchema,
  subject: z.string().min(1).max(200),
  body: z.string().min(1).max(10_000),
  followsTicketId: z.string().guid().optional(),
  messageHeaders: z.string().min(1).max(SUPPORT_MESSAGE_HEADERS_MAX, { message: SUPPORT_HEADERS_TOO_LONG }).optional(),
  clientRequestId: z.string().min(1).max(200).optional(),
  form: supportCreateFormSchema.optional(),
});
export type CreateTicketInput = z.infer<typeof createTicketInputSchema>;

export const createTicketWireInputSchema = createTicketInputSchema.extend({ category: z.string().min(1).max(64) });

export const SUPPORT_KB_AUDIENCES = ['public', 'signed_in', 'staff'] as const;
export const supportKbAudienceSchema = z.enum(SUPPORT_KB_AUDIENCES);

export const SUPPORT_KB_TITLE_MAX = 200;
export const SUPPORT_KB_BODY_MAX = 20_000;
export const SUPPORT_KB_LIBRARY_ID_MAX = 64;

export const supportKbArticleSchema = z.object({
  id: z.string().min(1),
  titleKey: z.string().min(1),
  bodyKey: z.string().min(1),
  version: z.number().int().positive().optional(),
  revision: z.number().int().positive().optional(),
  published: z.boolean().optional(),
  category: z.string().min(1).max(200).optional(),
  tags: z.array(z.string().min(1).max(200)).max(20).optional(),
  audience: supportKbAudienceSchema.optional(),
  title: z.string().min(1).max(SUPPORT_KB_TITLE_MAX).optional(),
  body: z.string().min(1).max(SUPPORT_KB_BODY_MAX).optional(),
  language: z.string().min(2).max(32).optional(),
  sectionId: z.string().min(1).max(SUPPORT_KB_LIBRARY_ID_MAX).optional(),
  updatedAt: z.string().datetime().optional(),
});
export type SupportKbArticle = z.infer<typeof supportKbArticleSchema>;

export const supportTicketEventKindSchema = z.enum([
  'opened',
  'assigned',
  'status_changed',
  'grounding_read',
  'escalated',
  'merged',
  'charts_lookup',
]);
export type SupportTicketEventKind = z.infer<typeof supportTicketEventKindSchema>;

export const supportTicketEventSchema = z.object({
  id: z.string().guid(),
  ticketId: z.string().guid(),
  sequence: z.number().int().positive(),
  kind: supportTicketEventKindSchema,
  actorId: z.string().guid(),
  actorRole: z.enum(['user', 'operator']),
  fromStatus: supportTicketStatusSchema.nullable(),
  toStatus: supportTicketStatusSchema.nullable(),
  note: z.string().max(500).nullable(),
  occurredAt: z.string().datetime(),
});
export type SupportTicketEvent = z.infer<typeof supportTicketEventSchema>;

export const supportCitationKindSchema = z.enum(['kb_article', 'account_state', 'ticket_comment']);

export const supportCitationSchema = z.object({
  kind: supportCitationKindSchema,
  ref: z.string().min(1).max(200),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  readAt: z.string().datetime(),
});

export const supportAccountGroundingSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('read'),
    state: accountStateSchema,
    readAt: z.string().datetime(),
  }),
  z.object({
    status: z.literal('unread'),
    reason: z.enum(['plane_dark', 'not_attempted']),
  }),
]);

export const supportEscalationReasonSchema = z.enum(['account_state', 'kyc_review', 'money_request', 'technical', 'other']);
export type SupportEscalationReason = z.infer<typeof supportEscalationReasonSchema>;

export const supportCaseFileSchema = z.object({
  ticketId: z.string().guid(),
  escalatedBy: z.string().guid(),
  reason: supportEscalationReasonSchema,
  citations: z.array(supportCitationSchema).min(1),
  grounding: supportAccountGroundingSchema,
  summary: z.string().min(1).max(2_000),
  createdAt: z.string().datetime(),
});
export type SupportCaseFile = z.infer<typeof supportCaseFileSchema>;

export const supportWaitingOnSchema = z.enum(['team', 'customer']);
export type SupportWaitingOn = z.infer<typeof supportWaitingOnSchema>;

export const supportTicketLifecycleSchema = z.object({
  ticketId: z.string().guid(),
  waitingOn: supportWaitingOnSchema.nullable(),
  waitingSince: z.string().datetime().nullable(),
  firstPublicReplyAt: z.string().datetime().nullable(),
  followsTicketId: z.string().guid().nullable(),
});
export type SupportTicketLifecycle = z.infer<typeof supportTicketLifecycleSchema>;

export const supportTicketPrioritySchema = z.enum(['low', 'normal', 'high', 'urgent']);
export type SupportTicketPriority = z.infer<typeof supportTicketPrioritySchema>;

export const supportTicketTypeSchema = z.enum(['question', 'problem', 'incident']);
export type SupportTicketType = z.infer<typeof supportTicketTypeSchema>;

export const SUPPORT_LABEL_MAX = 64;
export const SUPPORT_LABELS_MAX = 20;

export const supportLabelSchema = z
  .string()
  .min(1)
  .max(SUPPORT_LABEL_MAX)
  .regex(/^[A-Za-z0-9_-]+$/);

export const supportTicketPropertiesSchema = z.object({
  ticketId: z.string().guid(),
  priority: supportTicketPrioritySchema.nullable(),
  ticketType: supportTicketTypeSchema.nullable(),
  labels: z.array(supportLabelSchema).max(SUPPORT_LABELS_MAX),
  updatedAt: z.string().datetime().nullable(),
});
export type SupportTicketProperties = z.infer<typeof supportTicketPropertiesSchema>;

export const SUPPORT_CUSTOMER_PROPERTIES = ['priority', 'type'] as const;
export type SupportCustomerProperty = (typeof SUPPORT_CUSTOMER_PROPERTIES)[number];

export const SUPPORT_VIEW_SORT_KEYS = ['created', 'updated', 'subject', 'status', 'priority', 'score'] as const;
export const supportViewSortSchema = z
  .object({
    key: z.enum(SUPPORT_VIEW_SORT_KEYS),
    dir: z.enum(['asc', 'desc']),
  })
  .strict();
export type SupportViewSort = z.infer<typeof supportViewSortSchema>;

export interface SupportContract {
  createTicket(input: { userId: string } & CreateTicketInput): Promise<SupportTicket>;
  listMyTickets(input: { userId: string }): Promise<SupportTicket[]>;
  listAllTickets(): Promise<SupportTicket[]>;
  getTicket(input: { userId: string; ticketId: string; asOperator?: boolean }): Promise<SupportTicket>;
  comment(input: { userId: string; ticketId: string; body: string; asOperator?: boolean }): Promise<SupportComment>;
  listComments(input: { userId: string; ticketId: string; asOperator?: boolean }): Promise<SupportComment[]>;
  setStatus(input: { operatorId: string; ticketId: string; status: SupportTicketStatus; note?: string }): Promise<SupportTicket>;
}
