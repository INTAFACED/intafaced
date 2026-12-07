import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import type { AcademyPlanner, AcademyProgressPage } from '@intafaced/contracts/academy-catalogue';
import { SessionProvider } from '../session';
import { CourseGradesView, PlannerView, ProgressPageView, todoKey, type PlannerViewProps } from './AcademyProgressPage';
import { TimedQuizView } from './AcademyAssessment';

const html = (node: React.ReactNode) => renderToStaticMarkup(<SessionProvider>{node}</SessionProvider>);
const noop = () => undefined;

const page: AcademyProgressPage = {
  courses: [
    {
      slug: 'markets',
      visible: 3,
      completed: 1,
      percent: '33.3',
      items: [
        { slug: 'm-1', title: 'TEST reading the book', kind: 'lesson', completedAt: '2026-10-20T10:00:00.000Z' },
        { slug: 'm-2', title: 'TEST order types', kind: 'lesson', completedAt: null },
        { slug: 'm-3', title: 'TEST spreads', kind: 'workbook', completedAt: null },
      ],
    },
  ],
  grades: {
    rows: [
      {
        pending: false,
        slug: 'm-2',
        title: 'TEST order types',
        type: 'quiz',
        attempts: 2,
        score: '3',
        possible: '4',
        percent: '75.0',
        passed: true,
      },
      { pending: true, slug: 'm-3', title: 'TEST spreads', type: 'quiz', attempts: 1, hiddenUntil: '2026-10-30T00:00:00.000Z' },
    ],
    averages: [{ type: 'quiz', percent: '75.0', count: 1 }],
  },
  courseGrades: [],
};

describe('progress page', () => {
  it('charts each released quiz with its score and average, and holds a hidden result back behind a pending banner', () => {
    const out = html(<ProgressPageView page={page} />);
    expect(out).toContain('data-grade-chart="true"');
    expect(out).toContain('3 of 4 points (75.0%)');
    expect(out).toContain('Quiz average: 75.0% from one quiz');
    expect(out).toContain('data-grades-pending="1"');
    expect(out).toContain('One result is hidden until its release date.');
    expect(out).toMatch(/data-grade-row="m-3" data-grade-state="pending"/);
    expect(out).toContain('Result pending until');
    const pendingRow = out.slice(out.indexOf('data-grade-row="m-3"'));
    expect(pendingRow.slice(0, pendingRow.indexOf('</li>'))).not.toContain('points');
  });

  it('has empty states, never a zero chart: no course and no attempt', () => {
    const out = html(<ProgressPageView page={{ courses: [], grades: { rows: [], averages: [] }, courseGrades: [] }} />);
    expect(out).toContain('You are not enrolled in a course.');
    expect(out).toContain('No quiz attempts on your account.');
    expect(out).not.toContain('data-grade-chart');
    expect(out).not.toContain('average');
  });
});

const planner: AcademyPlanner = {
  todos: [
    { id: '11111111-1111-4111-8111-111111111111', text: 'TEST read chapter two', createdAt: '2026-10-20T10:00:00.000Z', doneAt: null },
    {
      id: '22222222-2222-4222-8222-222222222222',
      text: 'TEST quiz',
      createdAt: '2026-10-20T10:00:00.000Z',
      doneAt: '2026-10-21T10:00:00.000Z',
    },
  ],
  todoLimit: 50,
  revision: 2,
  goal: { itemsPerWeek: 3, reminder: true, setAt: '2026-10-20T10:00:00.000Z', doneThisWeek: 1 },
  reminderMail: 'vendor.email',
};
const plannerView = (over: Partial<PlannerViewProps> = {}) =>
  html(
    <PlannerView
      planner={planner}
      draft=""
      onDraft={noop}
      onAdd={noop}
      onDone={noop}
      onRemove={noop}
      goalDraft={{ itemsPerWeek: '3', reminder: true }}
      onGoalDraft={noop}
      onSaveGoal={noop}
      onSendReminder={noop}
      busy={false}
      problem={null}
      goalSaved={false}
      reminderAnswered={false}
      {...over}
    />,
  );

describe('planner', () => {
  it('says why Add is off when the owner set no limit, or the list is full', () => {
    expect(plannerView({ draft: 'x', planner: { ...planner, todoLimit: null } })).toContain('Academy has no limit set for to-do items');
    expect(plannerView({ draft: 'x', planner: { ...planner, todoLimit: 2 } })).toContain(
      'You keep 2 to-do items, the most Academy allows.',
    );
  });
});

describe('a quiz whose results are hidden until a date', () => {
  it('says the answers are in and when the result shows, with no score', () => {
    const out = html(
      <TimedQuizView
        quiz={{ slug: 'm-3', kind: 'quiz', passMark: 1, timeLimitSeconds: null, attemptLimit: null, reviewMode: 'answers', questions: [] }}
        attempt={{
          attemptId: '33333333-3333-4333-8333-333333333333',
          slug: 'm-3',
          number: 1,
          startedAt: '2026-10-20T10:00:00.000Z',
          deadlineAt: null,
          secondsLeft: null,
          answers: {},
          result: { hidden: true, hiddenUntil: '2026-10-30T00:00:00.000Z', finishedAt: '2026-10-20T10:05:00.000Z' },
        }}
        secondsLeft={null}
        resumed={false}
        timeUp={false}
        position={0}
        saving="idle"
        sending={false}
        review={null}
        problem={null}
        history={{ status: 'ready', data: [] }}
        onStart={noop}
        onAnswer={noop}
        onMove={noop}
        onFinish={noop}
        onRetryHistory={noop}
      />,
    );
    expect(out).toContain('Your answers are in. Your result shows on');
    expect(out).not.toContain('You scored');
    expect(out).not.toContain('Passed');
  });
});

describe('planner keys and number format', () => {
  it('names one add by revision and text: other text on the same revision is another add, the same text is the same', () => {
    expect(todoKey(3, 'TEST read')).toBe(todoKey(3, ' TEST read '));
    expect(todoKey(3, 'TEST read')).not.toBe(todoKey(3, 'TEST quiz'));
    expect(todoKey(3, 'TEST read')).not.toBe(todoKey(4, 'TEST read'));
    expect(todoKey(3, 'TEST read')).toMatch(/^todo:3:[0-9a-f]{8}$/);
  });
});

describe('course grades (AC-progress-02)', () => {
  const ID = (n: number) => `0f8fad5b-d9cb-469f-a165-7086772895${String(n).padStart(2, '0')}`;
  it('shows a grade as score / possible with the type average, and "Not attempted", never zero, where nothing was tried', () => {
    const out = html(
      <CourseGradesView
        courses={[
          {
            slug: 'risk-basics',
            title: 'TEST Risk basics',
            rows: [
              { state: 'graded', itemId: ID(1), title: 'TEST Write-up', type: 'assignment', score: '8', possible: '10' },
              { state: 'handed_in', itemId: ID(2), title: 'TEST Plan', type: 'assignment', possible: '10' },
              { state: 'not_attempted', itemId: ID(3), title: 'TEST Journal', type: 'assignment', possible: '10' },
            ],
            averages: [{ type: 'assignment', percent: '80.0', count: 1 }],
          },
        ]}
      />,
    );
    expect(out).toContain('data-course-grades="risk-basics"');
    expect(out).toContain('8 / 10');
    expect(out).toContain('Handed in, waiting for a grade');
    expect(out).toContain('Not attempted');
    expect(out).not.toMatch(/\b0 \/ 10\b/);
    expect(out).toContain('data-testid="type-average-assignment"');
    expect(out).toContain('Assignment average: 80% from 1 graded');
  });
});
