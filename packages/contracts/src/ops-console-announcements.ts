import { z } from 'zod';

export const ANNOUNCEMENT_KINDS = ['information', 'warning', 'error', 'success'] as const;
export type AnnouncementKind = (typeof ANNOUNCEMENT_KINDS)[number];

export const BANNER_WINDOW_INVALID = 'ops.banner_window_invalid' as const;
export const BANNER_CONFLICT = 'ops.banner_conflict' as const;
export const ANNOUNCEMENT_NOT_FOUND = 'ops.announcement_not_found' as const;
export const ANNOUNCEMENT_WITHDRAWN = 'ops.announcement_withdrawn' as const;
export const ANNOUNCEMENT_STORAGE_UNCONFIGURED = 'ops.announcement_storage_unconfigured' as const;

export const ANNOUNCEMENT_TITLE_MAX = 120;
export const ANNOUNCEMENT_BODY_MAX = 500;
export const ANNOUNCEMENT_DIALOG_MAX = 4000;
export const ANNOUNCEMENT_LINK_LABEL_MAX = 60;
export const ANNOUNCEMENT_LIST_LIMIT = 50;

export const ANNOUNCEMENT_LINK = /^(?:https:\/\/[^\s"'<>]{1,2000}|\/(?:[^\s"'<>/\\][^\s"'<>]{0,499})?)$/;

const iso = z.string().datetime({ offset: true });

export const announcementActionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  z.object({
    type: z.literal('link'),
    url: z.string().regex(ANNOUNCEMENT_LINK),
    label: z.string().trim().min(1).max(ANNOUNCEMENT_LINK_LABEL_MAX),
  }),
  z.object({ type: z.literal('dialog'), text: z.string().trim().min(1).max(ANNOUNCEMENT_DIALOG_MAX) }),
]);
export type AnnouncementAction = z.infer<typeof announcementActionSchema>;

const content = {
  kind: z.enum(ANNOUNCEMENT_KINDS),
  title: z.string().trim().min(1).max(ANNOUNCEMENT_TITLE_MAX),
  body: z.string().trim().max(ANNOUNCEMENT_BODY_MAX),
  action: announcementActionSchema,
  startsAt: iso,
  endsAt: iso,
};

export const announcementSchema = z.object({
  id: z.string().uuid(),
  ...content,
  status: z.enum(['draft', 'published', 'withdrawn']),
  createdBy: z.string(),
  createdAt: iso,
  publishedBy: z.string().nullable(),
  publishedAt: iso.nullable(),
  withdrawnBy: z.string().nullable(),
  withdrawnAt: iso.nullable(),
});
export type Announcement = z.infer<typeof announcementSchema>;

export type AnnouncementPhase = 'draft' | 'scheduled' | 'active' | 'ended' | 'withdrawn';

export function announcementPhase(a: Pick<Announcement, 'status' | 'startsAt' | 'endsAt'>, at: string): AnnouncementPhase {
  if (a.status !== 'published') return a.status;
  const now = Date.parse(at);
  if (now < Date.parse(a.startsAt)) return 'scheduled';
  return now < Date.parse(a.endsAt) ? 'active' : 'ended';
}

export const windowsOverlap = (a: Pick<Announcement, 'startsAt' | 'endsAt'>, b: Pick<Announcement, 'startsAt' | 'endsAt'>): boolean =>
  Date.parse(a.startsAt) < Date.parse(b.endsAt) && Date.parse(b.startsAt) < Date.parse(a.endsAt);

export function announcementWindowProblem(startsAt: string, endsAt: string, now: string, publishing: boolean): string | null {
  const start = Date.parse(startsAt);
  const end = Date.parse(endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 'The window needs a start and an end.';
  if (end <= start) return 'The window ends before it starts.';
  if (publishing && end <= Date.parse(now)) return 'The window has already ended.';
  return null;
}

export const announcementsListOutputSchema = z.object({
  items: z.array(announcementSchema),
  active: announcementSchema.nullable(),
  asOf: iso,
});
export type AnnouncementsList = z.infer<typeof announcementsListOutputSchema>;

export const announcementActiveOutputSchema = z.object({ active: announcementSchema.nullable(), asOf: iso });
export type AnnouncementActive = z.infer<typeof announcementActiveOutputSchema>;

export const announcementSaveInputSchema = z.object({
  key: z.string().regex(/^announcement:[0-9a-f]{16,64}$/),
  ...content,
  publish: z.boolean(),
});
export type AnnouncementSaveInput = z.infer<typeof announcementSaveInputSchema>;

export const announcementChangeInputSchema = z.object({ id: z.string().uuid(), op: z.enum(['publish', 'withdraw']) });
export type AnnouncementChangeInput = z.infer<typeof announcementChangeInputSchema>;

export const announcementWriteOutputSchema = z.object({
  announcement: announcementSchema,
  outcome: z.enum(['created', 'replayed', 'changed', 'noop']),
});
export type AnnouncementWriteOutput = z.infer<typeof announcementWriteOutputSchema>;
