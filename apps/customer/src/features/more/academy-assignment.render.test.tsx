import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { AcademyAssignmentView } from '@intafaced/contracts/academy-courses';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../../shared/preferences', async (original) => {
  const real = await original<typeof import('../../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

import { SessionProvider } from '../session';
import { AssignmentBrief } from './AcademyAssignment';

const html = (node: React.ReactNode) => renderToStaticMarkup(<SessionProvider>{node}</SessionProvider>);

const VIEW: AcademyAssignmentView = {
  itemId: '0f8fad5b-d9cb-469f-a165-70867728950e',
  courseSlug: 'risk-basics',
  courseTitle: 'Risk basics',
  title: 'Write-up',
  instructions: 'Size one trade.',
  points: '10',
  dueAt: '2026-10-25T12:00:00.000Z',
  text: 'required',
  file: 'optional',
  latePolicy: null,
  fileLimits: { maxBytes: 1_048_576, types: ['application/pdf', 'image/png'] },
  withdrawnAt: null,
  submissions: [],
  grade: null,
  nextVersion: 1,
  extension: null,
};

describe('an assignment page (AC-assignments-01)', () => {
  it('says the upload limits are not set rather than inventing one', () => {
    const out = html(<AssignmentBrief data={{ ...VIEW, fileLimits: { maxBytes: null, types: null } }} />);
    expect(out).toContain('the upload limits are not set, so no file is taken');
    expect(out).not.toContain('MiB');
  });
});
