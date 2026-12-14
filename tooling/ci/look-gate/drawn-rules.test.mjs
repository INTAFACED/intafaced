import test from 'node:test';
import assert from 'node:assert/strict';
import { antiSlopFindings, applyCrossRouteDates, crossRouteDateFindings, drawnFindings } from './drawn-rules.mjs';
import { newFindings } from './policy.mjs';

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

// Catches: conflicting date styles across different APP routes (each single page consistent on its own) passing
// look-gate unchecked, or pre-existing main date drift falsely blocking unrelated PRs (project-state decision PR #4930, project-state decision PR #4936).
test('cross-route date consistency catches conflicting or off-canonical date styles across APP routes and ratchets cleanly (project-state decision PR #4930, project-state decision PR #4936)', () => {
  const cleanRows = [
    { target: '/home', viewport: 'phone', drawn: { dates: [{ style: '9 Dec', example: '9 Dec' }] }, findings: {} },
    { target: '/money', viewport: 'phone', drawn: { dates: [{ style: '9 Dec', example: '21 Oct' }] }, findings: {} },
  ];
  assert.deepEqual(crossRouteDateFindings(cleanRows), []);

  const conflictingRows = [
    { target: '/home', viewport: 'phone', drawn: { dates: [{ style: '9 Dec', example: '9 Dec' }] }, findings: {} },
    { target: '/money', viewport: 'phone', drawn: { dates: [{ style: 'Dec 9', example: 'Dec 9' }] }, findings: {} },
    { target: '/pay', viewport: 'phone', drawn: { dates: [{ style: '12/9/26', example: '12/9/26' }] }, findings: {} },
  ];
  assert.deepEqual(
    crossRouteDateFindings(conflictingRows).map((h) => [h.target, h.items]),
    [
      ['/money', ['date style "Dec 9" conflicts across APP routes (standard is "9 Dec")']],
      ['/pay', ['date style "12/9/26" conflicts across APP routes (standard is "9 Dec")']],
    ],
  );

  assert.equal(
    crossRouteDateFindings([
      { target: '/money', viewport: 'phone', drawn: { dates: [{ style: 'Dec 9', example: 'Dec 9' }] }, findings: {} },
    ]).length,
    1,
  );

  const before = applyCrossRouteDates([
    { target: '/home', viewport: 'phone', drawn: { dates: [{ style: '9 Dec', example: '9 Dec' }] }, findings: {} },
    { target: '/academy', viewport: 'phone', drawn: { dates: [{ style: '9 December', example: '9 December' }] }, findings: {} },
    { target: '/money', viewport: 'phone', drawn: { dates: [{ style: '9 Dec', example: '9 Dec' }] }, findings: {} },
  ]);
  const afterSame = applyCrossRouteDates([
    { target: '/home', viewport: 'phone', drawn: { dates: [{ style: '9 Dec', example: '9 Dec' }] }, findings: {} },
    { target: '/academy', viewport: 'phone', drawn: { dates: [{ style: '9 December', example: '9 December' }] }, findings: {} },
    { target: '/money', viewport: 'phone', drawn: { dates: [{ style: '9 Dec', example: '9 Dec' }] }, findings: {} },
  ]);
  assert.deepEqual(newFindings(before, afterSame), []);

  const afterRegressed = applyCrossRouteDates([
    { target: '/home', viewport: 'phone', drawn: { dates: [{ style: '9 Dec', example: '9 Dec' }] }, findings: {} },
    { target: '/academy', viewport: 'phone', drawn: { dates: [{ style: '9 December', example: '9 December' }] }, findings: {} },
    { target: '/money', viewport: 'phone', drawn: { dates: [{ style: 'Dec 9', example: 'Dec 9' }] }, findings: {} },
  ]);
  assert.deepEqual(newFindings(before, afterRegressed), [
    {
      target: '/money',
      viewport: 'phone',
      kind: 'dates-cross-route',
      items: ['date style "Dec 9" conflicts across APP routes (standard is "9 Dec")'],
    },
  ]);
});
