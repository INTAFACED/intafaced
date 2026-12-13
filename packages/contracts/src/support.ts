import { z } from 'zod';
import { accountStateSchema } from './identity.js';
import { supportTicketCategorySchema } from './support-categories.js';
import { supportCreateFormSchema } from './support-forms.js';
import { SUPPORT_HEADERS_TOO_LONG, SUPPORT_MESSAGE_HEADERS_MAX } from './support-categories.js';
import { jsonValueSchema } from './procedure-strict-schema.js';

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
export const SUPPORT_ROUTING_ACTOR_ID = '00000000-0000-4000-8000-0000000a0001';

export const SUPPORT_CUSTOMER_STATUSES = ['awaiting_reply', 'open', 'solved'] as const;
export const supportCustomerStatusSchema = z.enum(SUPPORT_CUSTOMER_STATUSES);
export type SupportCustomerStatus = z.infer<typeof supportCustomerStatusSchema>;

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

export const supportCreatedByRequestInputSchema = z.object({ clientRequestId: z.string().min(1).max(200) });
export type SupportCreatedByRequestInput = z.infer<typeof supportCreatedByRequestInputSchema>;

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

export const SUPPORT_NOTE_MAX = 10_000;

export const supportInternalNoteInputSchema = z.object({
  ticketId: z.string().guid(),
  body: z.string().max(SUPPORT_NOTE_MAX),
  clientRequestId: z.string().min(1).max(200),
});
export type SupportInternalNoteInput = z.infer<typeof supportInternalNoteInputSchema>;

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
export type SupportKbAudience = z.infer<typeof supportKbAudienceSchema>;

export interface SupportKbViewer {
  signedIn: boolean;
  staff: boolean;
}

export function kbAudienceVisibleTo(audience: SupportKbAudience | undefined, viewer: SupportKbViewer): boolean {
  if (audience === undefined || audience === 'public') return true;
  if (audience === 'signed_in') return viewer.signedIn;
  return viewer.staff;
}

export const SUPPORT_KB_TITLE_MAX = 200;
export const SUPPORT_KB_BODY_MAX = 20_000;
export const SUPPORT_KB_LIBRARY_ID_MAX = 64;
export const SUPPORT_KB_STORED_TITLE_KEY = 'support.kb.stored.title';
export const SUPPORT_KB_STORED_BODY_KEY = 'support.kb.stored.body';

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

export const searchKbInputSchema = z
  .object({
    q: z.string().max(200).optional(),
    limit: z.number().int().positive().max(500).optional(),
  })
  .optional();
export type SearchKbInput = z.infer<typeof searchKbInputSchema>;

export const getKbArticleInputSchema = z.object({
  id: z.string().min(1).max(200),
  version: z.number().int().positive().optional(),
});
export type GetKbArticleInput = z.infer<typeof getKbArticleInputSchema>;

export const setKbAudienceInputSchema = z.object({
  id: z.string().min(1).max(200),
  baseRevision: z.number().int().positive(),
  audience: supportKbAudienceSchema,
});
export type SetKbAudienceInput = z.infer<typeof setKbAudienceInputSchema>;

export const kbAudienceChangesInputSchema = z.object({ id: z.string().min(1).max(200) }).strict();
export type KbAudienceChangesInput = z.infer<typeof kbAudienceChangesInputSchema>;

export const supportKbAudienceChangeSchema = z
  .object({
    articleId: z.string().min(1),
    fromAudience: supportKbAudienceSchema,
    toAudience: supportKbAudienceSchema,
    fromRevision: z.number().int().positive(),
    toRevision: z.number().int().positive(),
    actorId: z.string().min(1),
    createdAt: z.string().datetime(),
  })
  .strict();
export type SupportKbAudienceChange = z.infer<typeof supportKbAudienceChangeSchema>;
export const supportKbAudienceChangeListSchema = z.array(supportKbAudienceChangeSchema);

export const SUPPORT_KB_SEGMENT_CAP_UNSET = 'support.kb_segment_cap_unset';
export const SUPPORT_KB_SEGMENT_MEMBERSHIP_UNWIRED = 'support.kb_segment_membership_unwired';

export const setKbSegmentInputSchema = z
  .object({
    id: z.string().min(1).max(200),
    segment: z.string().trim().min(1).max(80),
  })
  .strict();
export type SetKbSegmentInput = z.infer<typeof setKbSegmentInputSchema>;

export function publicKbArticleOrNull(article: SupportKbArticle | null | undefined): SupportKbArticle | null {
  if (article == null) return null;
  if (article.published === false) return null;
  return article;
}

export function publishedKbArticles(articles: readonly SupportKbArticle[]): SupportKbArticle[] {
  return articles.filter((a) => publicKbArticleOrNull(a) !== null);
}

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
export type SupportCitationKind = z.infer<typeof supportCitationKindSchema>;

export const supportCitationSchema = z.object({
  kind: supportCitationKindSchema,
  ref: z.string().min(1).max(200),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  readAt: z.string().datetime(),
});
export type SupportCitation = z.infer<typeof supportCitationSchema>;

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
export type SupportAccountGrounding = z.infer<typeof supportAccountGroundingSchema>;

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

export const escalateTicketInputSchema = z.object({
  ticketId: z.string().guid(),
  reason: supportEscalationReasonSchema,
  summary: z.string().min(1).max(2_000),
  citedArticleIds: z.array(z.string().min(1).max(200)).max(20).optional(),
});
export type EscalateTicketInput = z.infer<typeof escalateTicketInputSchema>;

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

const propertyChangeBase = {
  logId: z.string().regex(/^[0-9]+$/),
  ticketId: z.string().guid(),
  setBy: z.string(),
  reason: z.string().nullable(),
  setAt: z.string().datetime(),
};
export const supportTicketPropertyChangeSchema = z.discriminatedUnion('field', [
  z.object({
    ...propertyChangeBase,
    field: z.literal('priority'),
    from: supportTicketPrioritySchema.nullable(),
    to: supportTicketPrioritySchema.nullable(),
  }),
  z.object({
    ...propertyChangeBase,
    field: z.literal('type'),
    from: supportTicketTypeSchema.nullable(),
    to: supportTicketTypeSchema.nullable(),
  }),
  z.object({
    ...propertyChangeBase,
    field: z.literal('labels'),
    from: z.array(supportLabelSchema).max(SUPPORT_LABELS_MAX),
    to: z.array(supportLabelSchema).max(SUPPORT_LABELS_MAX),
  }),
]);
export type SupportTicketPropertyChange = z.infer<typeof supportTicketPropertyChangeSchema>;

export const SUPPORT_CUSTOMER_PROPERTIES = ['priority', 'type'] as const;
export type SupportCustomerProperty = (typeof SUPPORT_CUSTOMER_PROPERTIES)[number];
export const SUPPORT_CUSTOMER_PROPERTIES_UNSET = 'support.customer_properties_unset';

export const supportMyTicketPropertiesSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('unset'), code: z.literal(SUPPORT_CUSTOMER_PROPERTIES_UNSET) }),
  z.object({
    status: z.literal('ok'),
    priority: z.object({ value: supportTicketPrioritySchema.nullable() }).nullable(),
    ticketType: z.object({ value: supportTicketTypeSchema.nullable() }).nullable(),
  }),
]);
export type SupportMyTicketProperties = z.infer<typeof supportMyTicketPropertiesSchema>;

export const setTicketPropertiesInputSchema = z
  .object({
    ticketId: z.string().guid(),
    priority: supportTicketPrioritySchema.nullable().optional(),
    ticketType: supportTicketTypeSchema.nullable().optional(),
    labels: z.array(supportLabelSchema).max(SUPPORT_LABELS_MAX).optional(),
    reason: z.string().min(1).max(500).optional(),
    clientRequestId: z.string().min(1).max(200),
  })
  .refine((v) => v.priority !== undefined || v.ticketType !== undefined || v.labels !== undefined, {
    message: 'set at least one of priority, ticketType or labels',
  });
export type SetTicketPropertiesInput = z.infer<typeof setTicketPropertiesInputSchema>;

export const SUPPORT_VIEW_ERROR_CODES = [
  'support.view_cap_unset',
  'support.view_cap_reached',
  'support.filter_invalid',
  'support.sort_invalid',
  'support.view_not_owner',
  'support.view_revision_stale',
] as const;
export type SupportViewErrorCode = (typeof SUPPORT_VIEW_ERROR_CODES)[number];

export const SUPPORT_VIEW_PERSONAL_CAP_KEY = 'support.view_personal_cap' as const;
export const SUPPORT_VIEW_SHARED_CAP_KEY = 'support.view_shared_cap' as const;

export const SUPPORT_VIEW_SORT_KEYS = ['created', 'updated', 'subject', 'status', 'priority', 'score'] as const;
export const supportViewSortSchema = z
  .object({
    key: z.enum(SUPPORT_VIEW_SORT_KEYS),
    dir: z.enum(['asc', 'desc']),
  })
  .strict();
export type SupportViewSort = z.infer<typeof supportViewSortSchema>;

export const supportViewCapSchema = z
  .object({
    cap: z.number().int().min(0).nullable(),
    missing: z.enum([SUPPORT_VIEW_PERSONAL_CAP_KEY, SUPPORT_VIEW_SHARED_CAP_KEY]).nullable(),
  })
  .strict()
  .refine((v) => (v.cap === null) !== (v.missing === null), {
    message: 'a cap is a number or a missing setting, not both and not neither',
  });
export type SupportViewCap = z.infer<typeof supportViewCapSchema>;

export const supportViewSchema = z
  .object({
    id: z.string().guid(),
    name: z.string().min(1).max(80),
    ownerId: z.string().guid(),
    shared: z.boolean(),
    filter: jsonValueSchema,
    sort: supportViewSortSchema.nullable(),
    layout: z.string().min(1).max(40).nullable(),
    favourite: z.boolean(),
    revision: z.number().int().positive(),
    updatedAt: z.string().datetime(),
  })
  .strict();
export type SupportView = z.infer<typeof supportViewSchema>;

export const supportViewListSchema = z
  .object({
    personalCap: supportViewCapSchema,
    sharedCap: supportViewCapSchema,
    views: z.array(supportViewSchema),
  })
  .strict();
export type SupportViewList = z.infer<typeof supportViewListSchema>;

export const supportViewCountsSchema = z
  .object({
    counts: z.array(
      z
        .object({
          viewId: z.string().guid(),
          count: z.number().int().min(0),
        })
        .strict(),
    ),
  })
  .strict();
export type SupportViewCounts = z.infer<typeof supportViewCountsSchema>;

export const supportViewSaveInputSchema = z
  .object({
    viewId: z.string().guid().optional(),
    name: z.string().trim().min(1).max(80),
    expectedRevision: z.number().int().min(0),
    shared: z.boolean(),
    filter: jsonValueSchema,
    sort: jsonValueSchema.nullable().optional(),
    layout: jsonValueSchema.nullable().optional(),
    favourite: z.boolean().optional(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type SupportViewSaveInput = z.infer<typeof supportViewSaveInputSchema>;

export const supportViewDeleteInputSchema = z
  .object({
    viewId: z.string().guid(),
    reason: z.string().trim().min(1).max(500),
  })
  .strict();
export type SupportViewDeleteInput = z.infer<typeof supportViewDeleteInputSchema>;

export interface SupportContract {
  createTicket(input: { userId: string } & CreateTicketInput): Promise<SupportTicket>;
  listMyTickets(input: { userId: string }): Promise<SupportTicket[]>;
  listAllTickets(): Promise<SupportTicket[]>;
  getTicket(input: { userId: string; ticketId: string; asOperator?: boolean }): Promise<SupportTicket>;
  comment(input: { userId: string; ticketId: string; body: string; asOperator?: boolean }): Promise<SupportComment>;
  listComments(input: { userId: string; ticketId: string; asOperator?: boolean }): Promise<SupportComment[]>;
  setStatus(input: { operatorId: string; ticketId: string; status: SupportTicketStatus; note?: string }): Promise<SupportTicket>;
  listKb(): Promise<SupportKbArticle[]>;
  searchKb(query: string): Promise<SupportKbArticle[]>;
  getKbArticle(id: string): Promise<SupportKbArticle | null>;
  listTicketEvents(input: { userId: string; ticketId: string; asOperator?: boolean }): Promise<SupportTicketEvent[]>;
  readAccountState(input: { operatorId: string; ticketId: string }): Promise<SupportAccountGrounding>;
  escalate(input: { operatorId: string } & EscalateTicketInput): Promise<SupportCaseFile>;
  getCaseFile(input: { operatorId: string; ticketId: string }): Promise<SupportCaseFile | null>;
}
