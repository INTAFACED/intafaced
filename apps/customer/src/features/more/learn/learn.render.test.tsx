import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import type { AcademyMyCourse, AcademyPublicCourse, AcademyPublicCourseCard } from '@intafaced/contracts/academy-catalogue';
import { SessionProvider } from '../../session';
import { CourseSectionView, YourCourses } from './LearnRoom';

const html = (node: React.ReactNode) => renderToStaticMarkup(<SessionProvider>{node}</SessionProvider>);

const card: AcademyPublicCourseCard = { slug: 'markets', items: 9, estimatedMinutes: 74 };
const item = (n: number, summary = `Summary ${n}`) => ({
  slug: `markets-${n}`,
  title: `Lesson ${n}`,
  kind: 'lesson' as const,
  path: 'markets' as const,
  order: n,
  summary,
  estimatedMinutes: 5 + n,
  type: 'lesson' as const,
});
const course = (count: number, summary: string | null = 'How a market is made.'): AcademyPublicCourse => ({
  slug: 'markets',
  summary,
  instructor: null,
  outcomes: [],
  syllabus: Array.from({ length: count }, (_, i) => item(i + 1)),
  certificate: null,
});

describe('Learn (S24)', () => {
  it('an enrolled course marks each item done, started or locked from the outline', () => {
    const states = new Map([
      ['markets-1', 'completed' as const],
      ['markets-2', 'started' as const],
      ['markets-3', 'locked' as const],
      ['markets-4', 'unlocked' as const],
    ]);
    const out = html(<CourseSectionView card={card} course={{ status: 'ready', data: course(5) }} states={states} />);
    expect(out).toContain('data-item-state="completed"');
    expect(out).toContain(' · Completed');
    expect(out).toContain(' · Started');
    expect(out).toContain(' · Locked');
    expect(out).toContain('data-item-state="unlocked"');
  });

  it('signed in: the enrolled courses with progress and where Continue goes, or that there are none', () => {
    const row: AcademyMyCourse = {
      slug: 'markets',
      status: 'in_progress',
      enrolledAt: '2026-11-01T00:00:00.000Z',
      startsAt: null,
      items: 4,
      completed: 1,
      firstItemSlug: 'markets-1',
      resumeItemSlug: 'markets-2',
    };
    const out = html(<YourCourses mine={{ status: 'ready', data: [row] }} />);
    expect(out).toContain('href="/academy/markets-2" data-my-course="markets"');
    expect(out).toContain('1 of 4 items done');
    expect(out).toContain('Continue');
    expect(html(<YourCourses mine={{ status: 'ready', data: [] }} />)).toContain('You are not enrolled in a course.');
  });
});
