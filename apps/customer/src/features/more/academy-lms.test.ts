import { describe, expect, it } from 'vitest';
import {
  buildTracking,
  certificateCards,
  certificateDocument,
  certificateState,
  emptyTracking,
  lessonStatus,
  readLastLesson,
  rememberLastLesson,
  resumeTarget,
  type CertDefinition,
  type CertGrant,
  type CertProgressRow,
  type LessonSummary,
} from './academy-lms';

const owner = '11111111-1111-4111-8111-111111111111';
const lesson = (
  slug: string,
  path: LessonSummary['path'],
  order: number,
  minutes = 10,
  kind: LessonSummary['kind'] = 'lesson',
): LessonSummary => ({
  slug,
  title: `Title ${slug}`,
  kind,
  path,
  order,
  summary: '',
  estimatedMinutes: minutes,
});
const lessons = [
  lesson('f-3', 'foundations', 3),
  lesson('f-1', 'foundations', 1, 10, 'playbook'),
  lesson('f-2', 'foundations', 2, 20, 'workbook'),
  lesson('m-1', 'markets', 1, 5),
  lesson('s-1', 'sovereign', 1, 7),
];
const definition: CertDefinition = { id: 'foundations-v1', title: 'Foundations', requiredItemSlugs: ['f-1', 'f-2'] };
const progress = (missing: string[], over: Partial<CertProgressRow> = {}): CertProgressRow => ({
  userId: owner,
  certId: definition.id,
  title: 'Foundations',
  requiredCount: 2,
  completedCount: 2 - missing.length,
  ratio: ((2 - missing.length) / 2).toFixed(4),
  missingItemSlugs: missing,
  complete: missing.length === 0,
  granted: false,
  grantIdempotencyKey: null,
  ...over,
});
const grant: CertGrant = {
  userId: owner,
  certId: definition.id,
  grantedAt: '2026-10-10T08:00:00.000Z',
  idempotencyKey: `cert:${owner}:${definition.id}`,
};

const completion = (itemSlug: string) => ({ itemSlug, completedAt: '2026-10-11T09:00:00.000Z' });

describe('tracking and lesson status', () => {
  it('reads recorded and pending from certificate progress, and everything else as open', () => {
    const tracking = buildTracking([definition], [progress(['f-2'])], []);
    expect(lessonStatus('f-1', tracking)).toBe('recorded');
    expect(lessonStatus('f-2', tracking)).toBe('pending');
    expect(lessonStatus('f-3', tracking)).toBe('open');
    expect(lessonStatus('anything', emptyTracking)).toBe('open');
  });

  it('records any lesson Academy lists as completed, whether or not a certificate requires it', () => {
    const tracking = buildTracking([definition], [progress(['f-2'])], [], [completion('f-3'), completion('m-1')]);
    expect(lessonStatus('f-3', tracking)).toBe('recorded');
    expect(lessonStatus('m-1', tracking)).toBe('recorded');
    expect(lessonStatus('f-2', tracking)).toBe('pending');
    expect(lessonStatus('s-1', tracking)).toBe('open');
  });

  it('does not leave a completed lesson pending for a certificate', () => {
    const tracking = buildTracking([definition], [progress(['f-2'])], [], [completion('f-2')]);
    expect(lessonStatus('f-2', tracking)).toBe('recorded');
    expect(tracking.pending.has('f-2')).toBe(false);
  });

  it('treats a lesson recorded for one certificate as recorded for the account', () => {
    const other: CertDefinition = { id: 'other', title: 'Other', requiredItemSlugs: ['f-2'] };
    const tracking = buildTracking(
      [definition, other],
      [progress([]), progress(['f-2'], { certId: 'other', requiredCount: 1, completedCount: 0 })],
      [],
    );
    expect(lessonStatus('f-2', tracking)).toBe('recorded');
  });
});

describe('resume', () => {
  const tracking = buildTracking([definition], [progress(['f-2'])], []);
  it('returns the last opened lesson while it is not recorded', () => {
    expect(resumeTarget('f-2', lessons, tracking)).toMatchObject({ reason: 'unfinished', lesson: { slug: 'f-2' } });
    expect(resumeTarget('f-3', lessons, tracking)).toMatchObject({ reason: 'unfinished', lesson: { slug: 'f-3' } });
  });
  it('moves to the next lesson in the path after a recorded one', () => {
    expect(resumeTarget('f-1', lessons, tracking)).toMatchObject({ reason: 'after-last', lesson: { slug: 'f-2' } });
  });
});

describe('last-lesson storage', () => {
  const memory = () => {
    const bytes = new Map<string, string>();
    return { getItem: (k: string) => bytes.get(k) ?? null, setItem: (k: string, v: string) => void bytes.set(k, v) };
  };
  it('remembers per account and ignores a missing account', () => {
    const store = memory();
    rememberLastLesson(owner, 'f-2', store);
    expect(readLastLesson(owner, store)).toBe('f-2');
    expect(readLastLesson('22222222-2222-4222-8222-222222222222', store)).toBeNull();
    rememberLastLesson(null, 'x', store);
    expect(readLastLesson(null, store)).toBeNull();
  });
  it('survives storage that throws or is absent', () => {
    const broken = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('quota');
      },
    };
    expect(() => rememberLastLesson(owner, 'f-2', broken)).not.toThrow();
    expect(readLastLesson(owner, broken)).toBeNull();
    expect(readLastLesson(owner, null)).toBeNull();
  });
});

describe('certificates', () => {
  it('derives each state from service facts only', () => {
    expect(certificateState(undefined, undefined)).toBe('not-started');
    expect(certificateState(progress(['f-1', 'f-2']), undefined)).toBe('not-started');
    expect(certificateState(progress(['f-2']), undefined)).toBe('in-progress');
    expect(certificateState(progress([]), undefined)).toBe('ready');
    expect(certificateState(progress([]), grant)).toBe('earned');
    expect(certificateState(progress([], { granted: true, grantIdempotencyKey: grant.idempotencyKey }), undefined)).toBe('earned');
  });

  it('issues a document only for an earned certificate, from the grant', () => {
    const earned = certificateCards(buildTracking([definition], [progress([])], [grant]))[0]!;
    expect(certificateDocument(earned, owner)).toEqual({
      title: 'Foundations',
      certId: 'foundations-v1',
      holder: owner,
      issuedAt: grant.grantedAt,
      reference: grant.idempotencyKey,
      code: null,
      requirements: 2,
      design: null,
    });
    // AC-certificates-03: a certificate issued under a design prints that revision, as the grant carries it.
    const design = {
      revision: 3,
      title: 'TEST Foundations',
      body: 'TEST body',
      signatories: [{ name: 'TEST Signer', role: 'TEST Director' }],
      disclaimer: 'TEST disclaimer',
      language: 'en',
      size: 'a4' as const,
      effortHours: null,
    };
    const designed = certificateCards(buildTracking([definition], [progress([])], [{ ...grant, design }]))[0]!;
    expect(certificateDocument(designed, owner)?.design).toEqual(design);
    const coded = certificateCards(buildTracking([definition], [progress([])], [{ ...grant, publicId: 'a'.repeat(32) }]))[0]!;
    expect(certificateDocument(coded, owner)?.code).toBe('a'.repeat(32));
    const ready = certificateCards(buildTracking([definition], [progress([])], []))[0]!;
    expect(certificateDocument(ready, owner)).toBeNull();
  });
});

describe('a revoked certificate', () => {
  it('is revoked, not earned, and has no printable sheet', () => {
    const grant = {
      userId: '11111111-1111-4111-8111-111111111111',
      certId: 'foundations-v1',
      grantedAt: '2026-10-24T12:00:00.000Z',
      idempotencyKey: 'cert:11111111-1111-4111-8111-111111111111:foundations-v1',
      status: 'revoked' as const,
    };
    expect(certificateState(undefined, grant)).toBe('revoked');
    expect(certificateState(undefined, { ...grant, status: 'valid' })).toBe('earned');
  });
});
