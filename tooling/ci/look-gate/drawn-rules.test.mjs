import test from 'node:test';
import assert from 'node:assert/strict';
import { antiSlopFindings, drawnFindings } from './drawn-rules.mjs';

// Catches: anti-slop look gate silently allowing missing logos, row status-pill spam, or verbose prose walls on beta APP routes (project-state decision PR #4911).
test('antiSlopFindings flags missing logos, row pills, prose walls, and phone fold overflow on core routes', () => {
  const dirty = {
    missingLogos: ['lettered logo fallback (TSLA)'],
    rowPills: ['row status pill "Active"'],
    proseWalls: ['32 prose words in "This screen lets you manage…"'],
    foldProse: 82,
  };
  assert.deepEqual(antiSlopFindings(dirty, { route: '/home', viewport: 'phone' }), {
    logos: ['lettered logo fallback (TSLA)'],
    'row-pills': ['row status pill "Active"'],
    'prose-wall': ['32 prose words in "This screen lets you manage…"'],
    'fold-prose': ['82 prose words above the fold on phone (ceiling 65)'],
  });
  assert.deepEqual(antiSlopFindings(dirty, { route: '/home', viewport: 'computer' }), {
    logos: ['lettered logo fallback (TSLA)'],
    'row-pills': ['row status pill "Active"'],
    'prose-wall': ['32 prose words in "This screen lets you manage…"'],
  });
  assert.deepEqual(antiSlopFindings(dirty, { route: '/helpdetail', viewport: 'phone' }), {
    logos: ['lettered logo fallback (TSLA)'],
    'row-pills': ['row status pill "Active"'],
  });
  assert.deepEqual(antiSlopFindings(dirty, { route: '/kit', viewport: 'phone' }), {
    'row-pills': ['row status pill "Active"'],
  });
  assert.deepEqual(
    antiSlopFindings({ missingLogos: [], rowPills: [], proseWalls: [], foldProse: 42 }, { route: '/home', viewport: 'phone' }),
    {},
  );
  assert.deepEqual(drawnFindings({ sizes: [], dates: [{ style: '9 Dec', example: '9 Dec' }] }), { sizes: [], dates: [] });
});
