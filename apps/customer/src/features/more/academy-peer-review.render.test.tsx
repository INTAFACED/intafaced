import { describe, expect, it, vi } from 'vitest';
import type { AcademyReviewState, AcademyReviewTask } from '@intafaced/contracts/academy-courses';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { academyLmsCopy } from './academy-lms-copy';
import { reviewCountLine, reviewFileName } from './AcademyPeerReview';

const t = academyLmsCopy.t;

const TASK: AcademyReviewTask = {
  id: '0f8fad5b-d9cb-469f-a165-70867728950e',
  kind: 'peer',
  ordinal: 2,
  text: 'TEST sizes from the stop.',
  file: { fileName: null, contentType: 'application/pdf', bytes: 2048 },
  criteria: [
    { name: 'Sizing', levels: ['0', '1', '2'] },
    { name: 'Working shown', levels: ['0', '0.5'] },
  ],
};
const STATE: AcademyReviewState = {
  itemId: '1f8fad5b-d9cb-469f-a165-70867728950e',
  stage: 'peer',
  peer: true,
  peerCount: 2,
  self: true,
  peerDone: 1,
  selfDone: false,
  task: TASK,
};

describe('peer and self review on an assignment page (AC-assignments-03)', () => {
  it('opens a classmate’s file under a neutral name, and the learner’s own under its own', () => {
    expect(reviewFileName(TASK, 'application/pdf')).toBe('classmate-2.pdf');
    const own = { ...TASK, kind: 'self' as const, ordinal: null, file: { fileName: 'mine.png', contentType: 'image/png', bytes: 9 } };
    expect(reviewFileName(own, 'image/png')).toBe('mine.png');
    expect(reviewCountLine({ ...STATE, stage: 'off', task: null }, t)).toBe('This assignment has no peer or self review.');
  });
});
