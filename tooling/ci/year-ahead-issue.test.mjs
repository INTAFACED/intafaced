// The nightly year-ahead run keeps one `bug` issue naming each failing test and the date it depends on (#14664).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ISSUE_TITLE, datesAhead, describe, issueBody, keepIssue, parseFailures, readFailures } from './year-ahead-issue.mjs';

const NOW = Date.UTC(2026, 11, 8, 3, 0, 0);
const iso = (days) => new Date(NOW + days * 86_400_000).toISOString().slice(0, 10);

test('reads the failing lines vitest (through turbo) and cargo leave, once each', () => {
  const text = [
    '\x1b[31msvc-bank:test:  FAIL  src/transfers.test.ts > transfers > send holds until the cut-off\x1b[0m',
    '::error::svc-bank:test:  FAIL  src/transfers.test.ts > transfers > send holds until the cut-off',
    '@intafaced/events:test:  FAIL  src/planted.test.ts [ src/planted.test.ts ]',
    'rust: test transfers::tests::send_db ... FAILED',
    'svc-bank:test:  ✓ src/ok.test.ts (3 tests)',
    'noise',
  ].join('\n');
  assert.deepEqual(parseFailures(text), [
    { kind: 'vitest', pkg: 'svc-bank', file: 'src/transfers.test.ts', test: 'transfers > send holds until the cut-off' },
    { kind: 'vitest', pkg: 'events', file: 'src/planted.test.ts', test: '' },
    { kind: 'rust', test: 'transfers::tests::send_db' },
  ]);
});

test('names only the dates inside the coming year, the ones a year-ahead clock passes', () => {
  const src = `const a = '${iso(200)}'; const b = '2020-01-01'; const c = '${iso(400)}'; const d = Date.UTC(2027, 0, 15);`;
  assert.deepEqual(datesAhead(src, NOW), [
    iso(200) < '2027-01-15' ? iso(200) : '2027-01-15',
    iso(200) < '2027-01-15' ? '2027-01-15' : iso(200),
  ]);
  assert.deepEqual(datesAhead(`'${iso(-3)}' and '${iso(0)}'`, NOW), [], 'today and the past are not ahead');
});

test('planted: a test failing only after a date 200 days ahead is named with that date, and opens the one bug issue', async () => {
  const root = mkdtempSync(join(tmpdir(), 'year-ahead-'));
  mkdirSync(join(root, 'packages/events/src'), { recursive: true });
  writeFileSync(join(root, 'packages/events/package.json'), JSON.stringify({ name: '@intafaced/events' }));
  writeFileSync(
    join(root, 'packages/events/src/planted.test.ts'),
    `it('a date 200 days ahead is still ahead', () => { expect(Date.parse('${iso(200)}T00:00:00Z')).toBeGreaterThan(Date.now()); });\n`,
  );
  const art = join(root, 'artifacts/year-ahead-failures-1-34');
  mkdirSync(art, { recursive: true });
  writeFileSync(join(art, 'failures.txt'), 'events:test:  FAIL  src/planted.test.ts > a date 200 days ahead is still ahead\n');

  const rows = describe(parseFailures(readFailures(join(root, 'artifacts'))), { root, now: NOW });
  assert.deepEqual(rows, [
    {
      kind: 'vitest',
      pkg: 'events',
      file: 'src/planted.test.ts',
      test: 'a date 200 days ahead is still ahead',
      where: 'packages/events/src/planted.test.ts',
      dates: [iso(200)],
    },
  ]);
  const body = issueBody({ rows, runUrl: 'https://run/1', now: NOW });
  assert.match(
    body,
    new RegExp(`\\| events: a date 200 days ahead is still ahead \\| \`packages/events/src/planted.test.ts\` \\| ${iso(200)} \\|`),
  );

  const calls = [];
  const api = async (method, path, payload) => {
    calls.push([method, path, payload]);
    return method === 'GET' ? [] : { number: 99 };
  };
  assert.deepEqual(await keepIssue({ api, result: 'failure', body, runUrl: 'https://run/1' }), { action: 'opened', number: 99 });
  assert.deepEqual(calls.at(-1), ['POST', '/issues', { title: ISSUE_TITLE, body, labels: ['bug'] }]);
});

test('a later red run updates the open issue; a green run closes it; a cancelled run touches nothing', async () => {
  const open = [
    { number: 7, title: ISSUE_TITLE },
    { number: 8, title: 'another bug' },
  ];
  const run = async (result) => {
    const calls = [];
    const api = async (method, path, payload) => (calls.push([method, path, payload]), method === 'GET' ? open : {});
    return { done: await keepIssue({ api, result, body: 'B', runUrl: 'U' }), writes: calls.filter(([m]) => m !== 'GET') };
  };
  const red = await run('failure');
  assert.deepEqual(red.done, { action: 'updated', number: 7 });
  assert.deepEqual(red.writes[0], ['PATCH', '/issues/7', { body: 'B' }]);
  const green = await run('success');
  assert.deepEqual(green.done, { action: 'closed', number: 7 });
  assert.deepEqual(green.writes.at(-1), ['PATCH', '/issues/7', { state: 'closed', state_reason: 'completed' }]);
  const cancelled = await run('cancelled');
  assert.deepEqual(cancelled, { done: { action: 'none' }, writes: [] });
});

test('a red run with no failing line still opens the issue, saying to read the log', () => {
  assert.match(issueBody({ rows: [], runUrl: 'U', now: NOW }), /the run failed before a test failed: read the log/);
});

test('a Rust test is found by its function in crates/', () => {
  const rows = describe([{ kind: 'rust', test: 'transfers::tests::send_db' }], {
    root: mkdtempSync(join(tmpdir(), 'year-ahead-rs-')),
    now: NOW,
    dirs: new Map(),
    grep: () => [],
  });
  assert.deepEqual(rows[0].where, null);
  assert.match(issueBody({ rows, runUrl: 'U', now: NOW }), /file not found: read the log/);
});
