import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { SessionProvider } from '../session';
import type { AcademyQuiz, AcademyQuizAttempt } from '@intafaced/contracts/academy-catalogue';
import { TimedQuizView, type TimedQuizViewProps } from './AcademyAssessment';
import { VerifyResult } from './AcademyCertificates';
import { busyOf, programmeGuards, type ProgrammeBusy } from './AcademyProgrammeOverview';
import type { Attempt } from './academy-flows';

const html = (node: React.ReactNode) => renderToStaticMarkup(<SessionProvider>{node}</SessionProvider>);
const code = '0123456789abcdef0123456789abcdef';

const quizData: AcademyQuiz = {
  slug: 'foundations-01',
  kind: 'quiz',
  passMark: 3,
  timeLimitSeconds: 600,
  attemptLimit: 2,
  reviewMode: 'answers',
  questions: [
    {
      id: 'q1',
      prompt: 'What is a spot trade?',
      kind: 'single',
      points: 2,
      choices: [
        { id: 'a', text: 'Immediate delivery' },
        { id: 'b', text: 'A future date' },
      ],
    },
    {
      id: 'q2',
      prompt: 'What does a limit order set?',
      kind: 'single',
      points: 1,
      choices: [
        { id: 'a', text: 'A worst price' },
        { id: 'b', text: 'A volume' },
      ],
    },
  ],
};
const attemptId = '22222222-2222-4222-8222-222222222222';
const openAttempt = (over: Partial<AcademyQuizAttempt> = {}): AcademyQuizAttempt => ({
  attemptId,
  slug: quizData.slug,
  number: 1,
  startedAt: '2026-10-12T10:00:00.000Z',
  deadlineAt: '2026-10-12T10:10:00.000Z',
  secondsLeft: 425,
  answers: {},
  result: null,
  ...over,
});
const [_q1, _q2] = quizData.questions as [AcademyQuiz['questions'][number], AcademyQuiz['questions'][number]];
const attempt = (score: number, at: string): Attempt => ({
  slug: quizData.slug,
  score,
  maxScore: 3,
  pass: score >= 3,
  submittedAt: at,
  hiddenUntil: null,
});
const history = { status: 'ready' as const, data: [attempt(3, '2026-10-12T10:00:00.000Z'), attempt(1, '2026-10-11T10:00:00.000Z')] };
const noop = () => undefined;
const quiz = (over: Partial<TimedQuizViewProps> = {}) =>
  html(
    <TimedQuizView
      quiz={quizData}
      attempt={null}
      secondsLeft={null}
      resumed={false}
      timeUp={false}
      position={0}
      saving="idle"
      sending={false}
      review={null}
      problem={null}
      history={history}
      onStart={noop}
      onAnswer={noop}
      onMove={noop}
      onFinish={noop}
      onRetryHistory={noop}
      {...over}
    />,
  );
const button = (page: string, label: string) => new RegExp(`<button[^>]*>(?:<[^>]+>)*${label}`).exec(page)?.[0] ?? '';

describe('timed quiz while an attempt is open', () => {
  it('locks the question and Finish while the submit is in flight', () => {
    const page = quiz({ attempt: openAttempt(), sending: true });
    expect(page).toMatch(/<fieldset[^>]*disabled/);
    expect(button(page, 'Submitting…')).toContain('disabled');
    expect(page).toContain('aria-busy="true"');
  });
});

describe('certificate verify box', () => {
  it('shows what Academy returned for a valid certificate, with the holder only when shared', () => {
    const page = html(
      <VerifyResult
        code={code}
        certificate={{ certId: 'foundations-v1', title: 'Foundations', grantedAt: '2026-10-10T08:00:00.000Z', status: 'valid' }}
      />,
    );
    expect(page).toContain('Foundations');
    expect(page).toContain('Not shared by the holder');
    expect(page).toContain('Valid');
    expect(page).toContain('October');
    expect(page).toContain(code);
    expect(page).toContain('has not been revoked');
    const named = html(
      <VerifyResult
        code={code}
        certificate={{
          certId: 'foundations-v1',
          title: 'Foundations',
          grantedAt: '2026-10-10T08:00:00.000Z',
          status: 'valid',
          holderName: 'A. Learner',
        }}
      />,
    );
    expect(named).toContain('A. Learner');
    expect(named).not.toContain('Not shared by the holder');
  });

  it('says plainly that a revoked certificate is no longer valid', () => {
    const page = html(
      <VerifyResult
        code={code}
        certificate={{ certId: 'foundations-v1', title: 'Foundations', grantedAt: '2026-10-10T08:00:00.000Z', status: 'revoked' }}
      />,
    );
    expect(page).toContain('Revoked');
    expect(page).toContain('It is no longer valid.');
    expect(page).not.toContain('>Valid<');
  });
});

describe('which busy state the buttons report', () => {
  const free = { stage: noop, disabled: false, isCurrent: () => true, result: null };
  it('tells this page’s own request from an unconfirmed one, and a free action from both', () => {
    expect(busyOf(free)).toBeNull();
    expect(busyOf({ ...free, disabled: true, busy: true })).toBe('inflight');
    expect(busyOf({ ...free, disabled: true, busy: false, snapshot: { status: 'other' } })).toBe('unconfirmed');
    expect(busyOf({ ...free, disabled: true, busy: false, snapshot: { status: 'empty', known: {} } })).toBe('unconfirmed');
    expect(busyOf({ ...free, busy: false, snapshot: { status: 'empty' } })).toBeNull();
  });
});

describe('programme enrolments', () => {
  it('keeps every button reason in the guard table', () => {
    const base = { signedIn: true, enrolments: 'ready' as const, enrolled: false, busy: null as ProgrammeBusy };
    expect(programmeGuards(base)).toEqual({ enrol: null, leave: 'refEnrollmentNotFound' });
    expect(programmeGuards({ ...base, enrolled: true })).toEqual({ enrol: 'enrolReasonEnrolled', leave: null });
    expect(programmeGuards({ ...base, busy: 'inflight' })).toEqual({ enrol: 'actionInFlightReason', leave: 'refEnrollmentNotFound' });
    expect(programmeGuards({ ...base, enrolled: true, busy: 'unconfirmed' })).toEqual({
      enrol: 'enrolReasonEnrolled',
      leave: 'actionUnconfirmedReason',
    });
    expect(programmeGuards({ ...base, signedIn: false })).toEqual({ enrol: 'signInReason', leave: 'signInReason' });
    expect(programmeGuards({ ...base, enrolments: 'loading' })).toEqual({
      enrol: 'enrolmentsLoadingReason',
      leave: 'enrolmentsLoadingReason',
    });
    expect(programmeGuards({ ...base, enrolments: 'failed' })).toEqual({
      enrol: 'enrolmentsUnreadableReason',
      leave: 'enrolmentsUnreadableReason',
    });
  });
});
