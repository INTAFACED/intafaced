/**
 * Tests for architecture-map.mjs: docs/ARCHITECTURE.md's counts and tables follow the folders.
 * No network. Run: node --test tooling/ci/architecture-map.test.mjs
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { currentFolders, problems, renderBlock } from './architecture-map.mjs';

const doc = readFileSync(new URL('../../docs/ARCHITECTURE.md', import.meta.url), 'utf8');
const folders = currentFolders();

test('project-state#2338: the hand-kept count (24 packages for 29) fails', () => {
  const s = doc.indexOf('<!-- architecture-map:start');
  const e = doc.indexOf('<!-- architecture-map:end -->') + '<!-- architecture-map:end -->'.length;
  const stale = renderBlock({ ...folders, packages: folders.packages.slice(0, 24) });
  const found = problems(doc.slice(0, s) + stale + doc.slice(e), folders);
  assert.ok(
    found.some((p) => p.includes('count block is stale')),
    found.join('\n'),
  );
});

test('project-state#2338: a services table with no svc-campaigns row fails', () => {
  const planted = doc
    .split('\n')
    .filter((l) => !l.startsWith('| `svc-campaigns`'))
    .join('\n');
  const found = problems(planted, folders);
  assert.ok(
    found.some((p) => p.includes('no row for `services/svc-campaigns`')),
    found.join('\n'),
  );
});
