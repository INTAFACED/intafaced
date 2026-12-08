import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AcademyGradingQueue } from './academy-grading-queue';
import type { GradingView } from '@/lib/academy/grading-model';

// intafaced#14085: J-academy-13 #2 pressed Grade on the served queue before React attached; the press did nothing, so no
// hold was taken (svc-academy never saw admin.openGrading) and the grade form never opened. The served queue keeps every
// control disabled until React runs it, so a press can only land once it counts.
const ITEM = '11111111-1111-4111-8111-111111111111';
const view: GradingView = {
  asOf: '2026-12-06T00:00:00.000Z',
  queue: {
    kind: 'ok',
    data: {
      itemId: ITEM,
      courseId: '22222222-2222-4222-8222-222222222222',
      title: 'TEST Essay',
      points: '10',
      leaseSeconds: 600,
      rows: [
        {
          submissionId: '33333333-3333-4333-8333-333333333333',
          alias: 1,
          version: 1,
          submittedAt: '2026-12-05T00:00:00.000Z',
          late: false,
          text: 'TEST Essay two.',
          file: null,
          peerReviews: { received: 0, meanTotal: null },
          grade: null,
          nextN: 1,
          lease: null,
        },
      ],
    },
  },
};

describe('grading queue before hydration (J-academy-13 #2)', () => {
  it('serves Grade, the filters and the bulk upload inside a disabled fieldset, so no press is lost before React runs the page', () => {
    const html = renderToStaticMarkup(<AcademyGradingQueue itemId={ITEM} initial={view} />);
    const open = html.match(/<fieldset[^>]*data-testid="grading-controls"[^>]*>/)?.[0];
    expect(open, html.slice(0, 400)).toBeDefined();
    expect(open).toMatch(/\sdisabled=""/);
    const inside = html.slice(html.indexOf(open!), html.lastIndexOf('</fieldset>'));
    expect(inside).toContain('TEST Essay two.');
    expect(inside).toContain('>Grade</button>');
    expect(inside).toContain('Upload grades</button>');
    expect(inside).toContain('>Ungraded</button>');
  });
});
