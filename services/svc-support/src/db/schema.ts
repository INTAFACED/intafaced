import { boolean, index, integer, jsonb, pgSchema, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { createdAt, pk } from '@intafaced/db';

export const schema = pgSchema('support');

export const tickets = schema.table('tickets', {
  id: pk(),
  userId: text('user_id').notNull(),
  category: text('category').notNull(),
  subject: text('subject').notNull(),
  body: text('body').notNull(),
  messageHeaders: text('message_headers'),
  status: text('status').$type<'open' | 'pending' | 'resolved' | 'closed'>().notNull().default('open'),
  assigneeId: text('assignee_id'),
  createdAt: createdAt(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
});

export const comments = schema.table('comments', {
  id: pk(),
  ticketId: uuid('ticket_id')
    .notNull()
    .references(() => tickets.id, { onDelete: 'cascade' }),
  authorId: text('author_id').notNull(),
  authorRole: text('author_role').$type<'user' | 'operator'>().notNull(),
  visibility: text('visibility').$type<'public' | 'internal'>().notNull().default('public'),
  body: text('body').notNull(),
  createdAt: createdAt(),
});

export const ticketEvents = schema.table(
  'ticket_events',
  {
    id: pk(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'restrict' }),
    sequence: integer('sequence').notNull(),
    kind: text('kind')
      .$type<'opened' | 'assigned' | 'status_changed' | 'grounding_read' | 'escalated' | 'merged' | 'charts_lookup'>()
      .notNull(),
    actorId: text('actor_id').notNull(),
    actorRole: text('actor_role').$type<'user' | 'operator'>().notNull(),
    fromStatus: text('from_status').$type<'open' | 'pending' | 'resolved' | 'closed'>(),
    toStatus: text('to_status').$type<'open' | 'pending' | 'resolved' | 'closed'>(),
    note: text('note'),
    occurredAt: timestamp('occurred_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('ticket_events_ticket_sequence_idx').on(t.ticketId, t.sequence),
    index('ticket_events_ticket_occurred_idx').on(t.ticketId, t.occurredAt),
  ],
);

export const ticketMerges = schema.table('ticket_merges', {
  sourceId: uuid('source_id')
    .primaryKey()
    .references(() => tickets.id, { onDelete: 'restrict' }),
  survivorId: uuid('survivor_id')
    .notNull()
    .references(() => tickets.id, { onDelete: 'restrict' }),
  actorId: text('actor_id').notNull(),
  reason: text('reason').notNull(),
  commentsMoved: integer('comments_moved').notNull(),
  attachmentsMoved: integer('attachments_moved').notNull(),
  mergedAt: timestamp('merged_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
});

export const caseFiles = schema.table('case_files', {
  id: pk(),
  ticketId: uuid('ticket_id')
    .notNull()
    .references(() => tickets.id, { onDelete: 'restrict' }),
  escalatedBy: text('escalated_by').notNull(),
  reason: text('reason').$type<'account_state' | 'kyc_review' | 'money_request' | 'technical' | 'other'>().notNull(),
  citations: jsonb('citations').notNull(),
  grounding: jsonb('grounding').notNull(),
  summary: text('summary').notNull(),
  createdAt: createdAt(),
});

export const kbArticles = schema.table('kb_articles', {
  id: text('id').primaryKey(),
  titleKey: text('title_key').notNull(),
  bodyKey: text('body_key').notNull(),
  revision: integer('revision').notNull(),
  published: boolean('published').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
});

export type TicketRow = typeof tickets.$inferSelect;
export type CommentRow = typeof comments.$inferSelect;
export type TicketEventRow = typeof ticketEvents.$inferSelect;
export type CaseFileRow = typeof caseFiles.$inferSelect;
export type KbArticleRow = typeof kbArticles.$inferSelect;

export const kbArticleVersions = schema.table(
  'kb_article_versions',
  {
    id: text('id').notNull(),
    version: integer('version').notNull(),
    titleKey: text('title_key').notNull(),
    bodyKey: text('body_key').notNull(),
    category: text('category'),
    tags: jsonb('tags').$type<string[] | null>(),
    audience: text('audience').notNull().default('public'),
    title: text('title'),
    body: text('body'),
    language: text('language'),
    sectionId: text('section_id'),
  },
  (t) => [primaryKey({ columns: [t.id, t.version] })],
);
export type KbArticleVersionRow = typeof kbArticleVersions.$inferSelect;

export const kbCategories = schema.table('kb_categories', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  position: integer('position').notNull(),
  retired: boolean('retired').notNull().default(false),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
});

export const kbSections = schema.table('kb_sections', {
  id: text('id').primaryKey(),
  categoryId: text('category_id').notNull(),
  name: text('name').notNull(),
  position: integer('position').notNull(),
  retired: boolean('retired').notNull().default(false),
  updatedBy: text('updated_by').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true, mode: 'date' }).notNull().defaultNow(),
});

export const writeReceipts = schema.table(
  'write_receipts',
  {
    procedure: text('procedure').notNull(),
    actorId: text('actor_id').notNull(),
    clientRequestId: text('client_request_id').notNull(),
    result: jsonb('result').notNull(),
  },
  (t) => [primaryKey({ columns: [t.procedure, t.actorId, t.clientRequestId] })],
);

export const ticketRatings = schema.table('ticket_ratings', {
  id: pk(),
  ticketId: uuid('ticket_id')
    .notNull()
    .unique()
    .references(() => tickets.id, { onDelete: 'restrict' }),
  userId: text('user_id').notNull(),
  score: integer('score').notNull(),
  note: text('note'),
  clientRequestId: text('client_request_id').notNull(),
  createdAt: createdAt(),
});

export const ticketAttachments = schema.table(
  'ticket_attachments',
  {
    id: pk(),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'restrict' }),
    ownerId: text('owner_id').notNull(),
    clientRequestId: text('client_request_id').notNull(),
    storeKey: text('store_key').notNull(),
    contentType: text('content_type').notNull(),
    byteLength: integer('byte_length').notNull(),
    scanState: text('scan_state').$type<'scanning' | 'clean' | 'blocked'>().notNull().default('clean'),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('ticket_attachments_owner_request_idx').on(t.ownerId, t.clientRequestId)],
);

export const kbFeedback = schema.table(
  'kb_feedback',
  {
    id: pk(),
    articleId: text('article_id').notNull(),
    version: integer('version').notNull(),
    userId: text('user_id').notNull(),
    helpful: boolean('helpful').notNull(),
    clientRequestId: text('client_request_id').notNull(),
    comment: text('comment'),
    ticketId: uuid('ticket_id').references(() => tickets.id, { onDelete: 'restrict' }),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('kb_feedback_user_article_version_idx').on(t.userId, t.articleId, t.version),
    uniqueIndex('kb_feedback_user_request_idx').on(t.userId, t.clientRequestId),
    index('kb_feedback_reader_at_idx').on(t.userId, t.createdAt),
  ],
);

export const kbSearchMisses = schema.table('kb_search_misses', {
  id: pk(),
  query: text('query').notNull(),
  resultCount: integer('result_count').notNull().default(0),
  createdAt: createdAt(),
});

export const kbSearchClicks = schema.table(
  'kb_search_clicks',
  {
    id: pk(),
    query: text('query').notNull(),
    articleId: text('article_id').notNull(),
    clientRequestId: text('client_request_id').notNull(),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex('kb_search_clicks_request_uq').on(t.clientRequestId)],
);
