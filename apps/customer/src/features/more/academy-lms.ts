import { z } from 'zod';
import type { AcademyCurriculumSummary } from '@intafaced/contracts/academy-catalogue';
import type { AcademyCertDefinition, AcademyCertProgress } from '@intafaced/contracts/academy-learner-procedures';
import { dayDate, stamp } from '../../shared/time';

const academyPaths = ['foundations', 'markets', 'builder', 'sovereign'] as const;
export type AcademyPath = (typeof academyPaths)[number];
export const isAcademyPath = (value: unknown): value is AcademyPath => academyPaths.includes(value as AcademyPath);

const ref = z.string().min(1);
export type LessonSummary = AcademyCurriculumSummary;

const certXpPlaneRow = z.object({
  emitEnabled: z.boolean(),
  policies: z.array(z.object({ certId: ref, xpDelta: z.number().int().safe() })),
});
export type CertXpPlaneRow = z.infer<typeof certXpPlaneRow>;

export type CertDefinition = AcademyCertDefinition;
export type CertProgressRow = AcademyCertProgress;
const publicCertCode = z.string().regex(/^[0-9a-f]{32}$/);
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
type CertGrant = z.infer<typeof certGrant>;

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

export type ResumeTarget = { lesson: LessonSummary; reason: 'unfinished' | 'after-last' | 'required' | 'start' };

const lastKey = (owner: string) => `intafaced:academy:last-lesson:${owner}`;
type Store = Pick<Storage, 'getItem' | 'setItem'>;
const defaultStore = (): Store | null => {
  try {
    return localStorage;
  } catch {
    return null;
  }
};
export function rememberLastLesson(owner: string | null | undefined, slug: string, store: Store | null = defaultStore()) {
  if (!owner || !store) return;
  try {
    store.setItem(lastKey(owner), slug);
  } catch {}
}

export function formatDay(iso: string, _locale?: string): string {
  return Number.isFinite(new Date(iso).getTime()) ? dayDate(iso) : iso;
}

export function formatMoment(iso: string, _locale?: string): string {
  return Number.isFinite(new Date(iso).getTime()) ? stamp(iso) : iso;
}

export const lessonHrefFor = (slug: string, certId?: string, path?: string) => {
  const params = new URLSearchParams();
  if (certId) params.set('cert', certId);
  if (path) params.set('path', path);
  return `/academy/${encodeURIComponent(slug)}${params.size ? '?' + params : ''}`;
};
