import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import type { AcademyMyCourse, AcademyPublicCourse, AcademyPublicCourseCard } from '@intafaced/contracts/academy-catalogue';
import { SessionProvider } from '../../session';
import type { Resource } from '../../../shared/resource';
import { AcademyLinks, CourseList, CourseSectionView, LearnHero, YourCourses } from './LearnRoom';

const html = (node: React.ReactNode) => renderToStaticMarkup(<SessionProvider>{node}</SessionProvider>);
const failed = <T,>(code: string): Resource<T> => ({
  status: 'failed',
  failure: { ok: false, reason: 'error', status: 503, code, message: 'down' } as Extract<Resource<T>, { status: 'failed' }>['failure'],
});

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
  it('the hero is the page heading, with its strip and line', () => {
    const out = html(<LearnHero />);
    expect(out).toContain('<h1 class="learn-hero-title">Learn how markets and money work</h1>');
    expect(out).toContain('learn-hero-strip');
  });

  it('a course shows its first three items as cards, the next four as the list, and links to the whole course', () => {
    const out = html(<CourseSectionView card={card} course={{ status: 'ready', data: course(9) }} states={null} />);
    expect(out).toContain('>Markets</h2>');
    expect(out).toContain('How a market is made.');
    expect(out.match(/data-learn-card=/g)).toHaveLength(3);
    for (const n of [1, 2, 3]) expect(out).toContain(`href="/academy/markets-${n}" data-learn-card="markets-${n}"`);
    expect(out).toContain('There’s more to learn');
    expect(out.match(/class="learn-more-row"/g)).toHaveLength(4);
    expect(out).toContain('href="/academy/markets-7"');
    expect(out).not.toContain('markets-8');
    expect(out).toContain('href="/academy/learning/course/markets">See the Markets course</a>');
  });

  it('a course with no summary says its size; one with three items or fewer has no more-to-learn list', () => {
    const out = html(<CourseSectionView card={card} course={{ status: 'ready', data: course(2, null) }} states={null} />);
    expect(out).toContain('9 items · 74 min');
    expect(out).not.toContain('There’s more to learn');
    expect(out.match(/data-learn-card=/g)).toHaveLength(2);
    expect(out).toContain('See the Markets course');
  });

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

  it('while a course reads, its cards keep their places; a refused read says why, with no card', () => {
    const waiting = html(<CourseSectionView card={card} course={{ status: 'loading' }} states={null} />);
    expect(waiting.match(/learn-card-ghost/g)).toHaveLength(3);
    expect(waiting).toContain('>Markets</h2>');
    const refused = html(<CourseSectionView card={card} course={failed('academy.course_not_found')} states={null} />);
    expect(refused).toContain('data-testid="failure"');
    expect(refused).not.toContain('data-learn-card');
  });

  it('the course list: waiting, refused, nothing published, or one section per course', () => {
    const each = (c: AcademyPublicCourseCard) => <p key={c.slug}>{c.slug}</p>;
    expect(html(<CourseList resource={{ status: 'loading' }}>{each}</CourseList>)).toContain('data-learn-waiting="true"');
    expect(html(<CourseList resource={failed('INTERNAL')}>{each}</CourseList>)).toContain('data-testid="failure"');
    const empty = html(<CourseList resource={{ status: 'ready', data: [] }}>{each}</CourseList>);
    expect(empty).toContain('Nothing is published in the Academy.');
    const two = html(
      <CourseList resource={{ status: 'ready', data: [card, { slug: 'builder', items: 2, estimatedMinutes: 10 }] }}>{each}</CourseList>,
    );
    expect(two).toContain('<p>markets</p><p>builder</p>');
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

  it('the rest of the Academy: one row per section at its own address', () => {
    const out = html(<AcademyLinks />);
    for (const href of ['/academy/learning', '/academy/certificates', '/academy/rooms', '/academy/videos', '/academy/programmes'])
      expect(out).toContain(`href="${href}"`);
    expect(out).toContain('href="/academy">See the Academy</a>');
  });
});
