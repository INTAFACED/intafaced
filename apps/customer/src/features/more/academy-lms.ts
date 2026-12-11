import { z } from 'zod';
import type { AcademyCurriculumSummary } from '@intafaced/contracts/academy-catalogue';
import type { AcademyCertDefinition, AcademyCertProgress } from '@intafaced/contracts/academy-learner-procedures';
import { dateTimeFormatter } from '@intafaced/i18n/display';

export const academyPaths = ['foundations', 'markets', 'builder', 'sovereign'] as const;
export type AcademyPath = (typeof academyPaths)[number];
export const isAcademyPath = (value: unknown): value is AcademyPath => academyPaths.includes(value as AcademyPath);

const ref = z.string().min(1);
export type LessonSummary = AcademyCurriculumSummary;

const certXpPlaneRow = z.object({
  emitEnabled: z.boolean(),
  policies: z.array(z.object({ certId: ref, xpDelta: z.number().int().safe() })),
});
export type CertXpPlaneRow = z.infer<typeof certXpPlaneRow>;

export function certificateXp(plane: CertXpPlaneRow, certId: string): { kind: 'worth' | 'off'; xp: number } | { kind: 'none' } {
  const policy = plane.policies.find((row) => row.certId === certId);
  if (!policy || policy.xpDelta <= 0) return { kind: 'none' };
  return { kind: plane.emitEnabled ? 'worth' : 'off', xp: policy.xpDelta };
}

export type CertDefinition = AcademyCertDefinition;
const certPathRow = z.object({
  path: z.enum(academyPaths),
  certId: ref.nullable(),
  refusal: z.literal('academy.certificate_unpublished').nullable(),
});
export type CertPathRow = z.infer<typeof certPathRow>;
export type CertProgressRow = AcademyCertProgress;
export const publicCertCode = z.string().regex(/^[0-9a-f]{32}$/);
const certGrant = z.object({
  userId: z.string().guid(),
  certId: ref,
  grantedAt: z.string().datetime({ offset: true }),
  idempotencyKey: ref,
  publicId: publicCertCode.optional(),
  status: z.enum(['valid', 'revoked']).optional(),
  design: z
    .object({
      revision: z.number().int().positive(),
      title: z.string().min(1),
      body: z.string().min(1),
      signatories: z.array(z.object({ name: z.string().min(1), role: z.string().min(1) })),
      disclaimer: z.string().nullable(),
      language: z.string().min(1),
      size: z.enum(['a4', 'letter']),
      effortHours: z.string().nullable(),
    })
    .nullable()
    .optional(),
});
export type CertGrant = z.infer<typeof certGrant>;

const completionRow = z.object({ itemSlug: ref, completedAt: z.string().datetime({ offset: true }) });
export type CompletionRow = z.infer<typeof completionRow>;

export type Tracking = {
  recorded: ReadonlySet<string>;
  pending: ReadonlySet<string>;
  grants: readonly CertGrant[];
  definitions: readonly CertDefinition[];
  progress: readonly CertProgressRow[];
};

export type LessonStatus = 'recorded' | 'pending' | 'open';

export function buildTracking(
  definitions: readonly CertDefinition[],
  progress: readonly CertProgressRow[],
  grants: readonly CertGrant[],
  completions: readonly CompletionRow[] = [],
): Tracking {
  const recorded = new Set<string>(completions.map((row) => row.itemSlug));
  const pending = new Set<string>();
  for (const definition of definitions) {
    const row = progress.find((p) => p.certId === definition.id);
    if (!row) continue;
    for (const slug of definition.requiredItemSlugs) {
      if (row.missingItemSlugs.includes(slug)) pending.add(slug);
      else recorded.add(slug);
    }
  }
  for (const slug of recorded) pending.delete(slug);
  return { recorded, pending, grants, definitions, progress };
}

export function lessonStatus(slug: string, tracking: Tracking): LessonStatus {
  if (tracking.recorded.has(slug)) return 'recorded';
  if (tracking.pending.has(slug)) return 'pending';
  return 'open';
}

const byOrder = (a: LessonSummary, b: LessonSummary) => a.order - b.order || a.slug.localeCompare(b.slug);

export type PathSummary = {
  path: AcademyPath;
  lessons: LessonSummary[];
  minutes: number;
  playbooks: number;
  workbooks: number;
  readings: number;
};

export function groupByPath(lessons: readonly LessonSummary[]): PathSummary[] {
  return academyPaths
    .map((path) => {
      const inPath = lessons.filter((l) => l.path === path).sort(byOrder);
      return {
        path,
        lessons: inPath,
        minutes: inPath.reduce((sum, l) => sum + l.estimatedMinutes, 0),
        playbooks: inPath.filter((l) => l.kind === 'playbook').length,
        workbooks: inPath.filter((l) => l.kind === 'workbook').length,
        readings: inPath.filter((l) => l.kind === 'lesson').length,
      };
    })
    .filter((p) => p.lessons.length > 0);
}

export type PathProgress = {
  total: number;
  recorded: number;
  pending: number;
  open: number;
  percent: number | null;
};

export function pathProgress(lessons: readonly LessonSummary[], tracking: Tracking): PathProgress {
  let recorded = 0;
  let pending = 0;
  for (const lesson of lessons) {
    const status = lessonStatus(lesson.slug, tracking);
    if (status === 'recorded') recorded++;
    else if (status === 'pending') pending++;
  }
  return {
    total: lessons.length,
    recorded,
    pending,
    open: lessons.length - recorded - pending,
    percent: lessons.length === 0 ? null : Math.floor((recorded / lessons.length) * 100),
  };
}

export function neighbours(lessons: readonly LessonSummary[], slug: string) {
  const ordered = [...lessons].sort(byOrder);
  const index = ordered.findIndex((l) => l.slug === slug);
  if (index < 0) return { previous: null, next: null, position: 0, total: ordered.length };
  return { previous: ordered[index - 1] ?? null, next: ordered[index + 1] ?? null, position: index + 1, total: ordered.length };
}

export function nextUp(lessons: readonly LessonSummary[], tracking: Tracking): LessonSummary | null {
  const ordered = [...lessons].sort(byOrder);
  return (
    ordered.find((l) => lessonStatus(l.slug, tracking) === 'pending') ??
    ordered.find((l) => lessonStatus(l.slug, tracking) === 'open') ??
    null
  );
}

export type ResumeTarget = { lesson: LessonSummary; reason: 'unfinished' | 'after-last' | 'required' | 'start' };

export function resumeTarget(lastSlug: string | null, all: readonly LessonSummary[], tracking: Tracking): ResumeTarget | null {
  const last = lastSlug ? all.find((l) => l.slug === lastSlug) : undefined;
  if (last) {
    if (lessonStatus(last.slug, tracking) !== 'recorded') return { lesson: last, reason: 'unfinished' };
    const after = neighbours(
      all.filter((l) => l.path === last.path),
      last.slug,
    ).next;
    if (after) return { lesson: after, reason: 'after-last' };
  }
  const required = [...all]
    .sort((a, b) => academyPaths.indexOf(a.path) - academyPaths.indexOf(b.path) || byOrder(a, b))
    .find((l) => tracking.pending.has(l.slug));
  if (required) return { lesson: required, reason: 'required' };
  const first = groupByPath(all)[0]?.lessons[0];
  return first ? { lesson: first, reason: 'start' } : null;
}

const lastKey = (owner: string) => `intafaced:academy:last-lesson:${owner}`;
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const defaultStore = (): Store | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};
export function readLastLesson(owner: string | null | undefined, store: Store | null = defaultStore()): string | null {
  if (!owner || !store) return null;
  try {
    const value = store.getItem(lastKey(owner));
    return value && value.length <= 120 ? value : null;
  } catch {
    return null;
  }
}
export function rememberLastLesson(owner: string | null | undefined, slug: string, store: Store | null = defaultStore()) {
  if (!owner || !store) return;
  try {
    store.setItem(lastKey(owner), slug);
  } catch {
  }
}

export type CertificateState = 'earned' | 'revoked' | 'ready' | 'issuing' | 'in-progress' | 'not-started';

function certificateState(progress: CertProgressRow | undefined, grant: CertGrant | undefined): CertificateState {
  if (grant?.status === 'revoked') return 'revoked';
  if (grant || progress?.granted) return 'earned';
  if (!progress) return 'not-started';
  if (progress.complete && progress.issue?.issuesAt) return 'issuing';
  if (progress.complete) return 'ready';
  return progress.completedCount > 0 ? 'in-progress' : 'not-started';
}

export type CertificateCard = {
  definition: CertDefinition;
  state: CertificateState;
  progress: CertProgressRow | undefined;
  grant: CertGrant | undefined;
  percent: number;
};

export function certificateCards(tracking: Tracking): CertificateCard[] {
  return tracking.definitions.map((definition) => {
    const progress = tracking.progress.find((p) => p.certId === definition.id);
    const grant = tracking.grants.find((g) => g.certId === definition.id);
    const required = progress?.requiredCount ?? definition.requiredItemSlugs.length;
    return {
      definition,
      progress,
      grant,
      state: certificateState(progress, grant),
      percent: required === 0 || !progress ? 0 : Math.floor((progress.completedCount / required) * 100),
    };
  });
}

export function certificateLessons(card: CertificateCard, lessons: readonly LessonSummary[]) {
  return card.definition.requiredItemSlugs.map((slug) => ({
    slug,
    lesson: lessons.find((l) => l.slug === slug),
    recorded: card.progress ? !card.progress.missingItemSlugs.includes(slug) : false,
  }));
}

export function certificateDocument(card: CertificateCard, owner: string) {
  if (!card.grant || card.state !== 'earned') return null;
  return {
    title: card.definition.title,
    certId: card.definition.id,
    holder: owner,
    issuedAt: card.grant.grantedAt,
    reference: card.grant.idempotencyKey,
    code: card.grant.publicId ?? null,
    requirements: card.definition.requiredItemSlugs.length,
    design: card.grant.design ?? null,
  };
}

export function parseVerifyCode(raw: string): { kind: 'code'; code: string } | { kind: 'grant-reference' } | { kind: 'invalid' } {
  const trimmed = raw.trim();
  const code = trimmed.toLowerCase();
  if (publicCertCode.safeParse(code).success) return { kind: 'code', code };
  return parseVerifyReference(trimmed).ok ? { kind: 'grant-reference' } : { kind: 'invalid' };
}

function parseVerifyReference(raw: string): { ok: true; certId: string } | { ok: false } {
  const match = /^cert:([0-9a-f-]{36}):([a-z0-9][a-z0-9-]{0,63})$/i.exec(raw.trim());
  return match ? { ok: true, certId: match[2]! } : { ok: false };
}

export function issueWait(delayMinutes: number): { unit: 'waitDays' | 'waitHours' | 'waitMinutes'; n: number } {
  if (delayMinutes % 1440 === 0) return { unit: 'waitDays', n: delayMinutes / 1440 };
  if (delayMinutes % 60 === 0) return { unit: 'waitHours', n: delayMinutes / 60 };
  return { unit: 'waitMinutes', n: delayMinutes };
}

export function formatDay(iso: string, locale: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return iso;
  try {
    return dateTimeFormatter({ dateStyle: 'long', timeZone: 'UTC' }, locale).format(date);
  } catch {
    return iso.slice(0, 10);
  }
}

export function formatMoment(iso: string, locale: string): string {
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return iso;
  try {
    return dateTimeFormatter({ dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }, locale).format(date) + ' UTC';
  } catch {
    return iso.slice(0, 16).replace('T', ' ') + ' UTC';
  }
}

export const lessonHrefFor = (slug: string, certId?: string, path?: string) => {
  const params = new URLSearchParams();
  if (certId) params.set('cert', certId);
  if (path) params.set('path', path);
  return `/academy/${encodeURIComponent(slug)}${params.size ? '?' + params : ''}`;
};

export function roomSummary(sessions: readonly { status: 'scheduled' | 'live' | 'ended' | 'cancelled' }[]) {
  return {
    live: sessions.filter((s) => s.status === 'live').length,
    scheduled: sessions.filter((s) => s.status === 'scheduled').length,
  };
}

export type AcademyTab = 'Learning' | 'Certificates' | 'Rooms' | 'Videos' | 'Programmes';
export const academyTabs: readonly (readonly [AcademyTab, string])[] = [
  ['Learning', 'learning'],
  ['Certificates', 'certificates'],
  ['Rooms', 'rooms'],
  ['Videos', 'videos'],
  ['Programmes', 'programmes'],
];
export const academyTabHref = (tab: AcademyTab) => `/academy/${academyTabs.find(([name]) => name === tab)![1]}`;

export type AcademyRoute =
  | { kind: 'tab'; tab: AcademyTab; hub?: true }
  | { kind: 'progress' }
  | { kind: 'reader'; slug: string | undefined }
  | { kind: 'course'; slug: string | undefined }
  | { kind: 'assignment'; slug: string | undefined; itemId: string | undefined }
  | { kind: 'verify'; code: string | undefined }
  | { kind: 'programme'; slug: string }
  | { kind: 'discussion'; courseSlug: string; postId: string | undefined }
  | { kind: 'messages'; conversationId: string | undefined };
export const academyCourseHref = (slug: string) => `/academy/learning/course/${encodeURIComponent(slug)}`;
export const academyAssignmentHref = (slug: string, itemId: string) =>
  `${academyCourseHref(slug)}/assignment/${encodeURIComponent(itemId)}`;
export const academyProgrammeHref = (slug: string) => `/academy/programmes/${encodeURIComponent(slug)}`;
export const academyDiscussionHref = (courseSlug: string, postId?: string) =>
  `/academy/rooms/discussion/${encodeURIComponent(courseSlug)}${postId ? `/${encodeURIComponent(postId)}` : ''}`;
export const academyMessagesHref = (conversationId?: string) =>
  `/academy/rooms/messages${conversationId ? `/${encodeURIComponent(conversationId)}` : ''}`;
export const academyVerifyHref = (code: string) => `/academy/certificates/verify/${encodeURIComponent(code)}`;
export const academyCourseSignInHref = (slug: string) => `/login?redirect=${encodeURIComponent(academyCourseHref(slug))}`;
const decoded = (segment: string) => {
  try {
    return decodeURIComponent(segment);
  } catch {
    return undefined;
  }
};
export function academyRoute(pathname: string): AcademyRoute {
  const [, , segment, part, course, child, itemId] = pathname.split('/');
  if (!segment) return { kind: 'tab', tab: 'Learning', hub: true };
  if (segment === 'learning' && part === 'course' && child === 'assignment')
    return { kind: 'assignment', slug: course ? decoded(course) : undefined, itemId: itemId ? decoded(itemId) : undefined };
  if (segment === 'learning' && part === 'course') return { kind: 'course', slug: course ? decoded(course) : undefined };
  if (segment === 'certificates' && part === 'verify') return { kind: 'verify', code: course ? decoded(course) : undefined };
  if (segment === 'rooms' && part === 'discussion' && course)
    return { kind: 'discussion', courseSlug: decoded(course) ?? course, postId: child ? decoded(child) : undefined };
  if (segment === 'rooms' && part === 'messages') return { kind: 'messages', conversationId: course ? decoded(course) : undefined };
  if (segment === 'programmes' && part) return { kind: 'programme', slug: decoded(part) ?? part };
  const tab = academyTabs.find(([, slug]) => slug === segment);
  if (tab) return { kind: 'tab', tab: tab[0] };
  if (segment === 'progress') return { kind: 'progress' };
  return { kind: 'reader', slug: decoded(segment) };
}

export function academySectionRedirect(pathname: string, search: string): string | undefined {
  if (pathname !== '/academy') return undefined;
  const query = new URLSearchParams(search);
  const section = query.get('section');
  const known = section === 'progress' || academyTabs.some(([, slug]) => slug === section);
  if (!section || !known) return undefined;
  query.delete('section');
  return `/academy/${section}${query.size ? `?${query}` : ''}`;
}
