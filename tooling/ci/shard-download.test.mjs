/**
 * shard-download.mjs: the journeys run's shard reports are downloaded with a spent API budget waited out, never swallowed.
 * The planted case is run 4084 (43127556856, 12 Nov 2026): its merge got "HTTP 403: API rate limit exceeded for
 * installation", carried on with 0 of 32 shard reports, and saved no report.json. Run by tooling/scripts/tooling-tests.mjs.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

// #13396: the scoreboard's own shard download spent one REST call per shard (62 on run 47402270690's 60 shards) from the
// hourly budget every merge seal needs. It now goes through the runner's artifact service, which spends none; this keeps it
// there and keeps the layout the merge reads (one folder per shard artifact, a re-run's newest copy of each).
test('the scoreboard downloads its shards through the artifact service, never the API budget', () => {
  const yml = readFileSync(new URL('../../.github/workflows/real-app-journeys.yml', import.meta.url), 'utf8');
  const at = yml.indexOf('- name: Download the shards');
  assert.ok(at > 0, 'real-app-journeys.yml has a "Download the shards" step');
  const step = yml.slice(at, yml.indexOf('\n      - ', at + 1));
  assert.match(step, /uses: actions\/download-artifact@[0-9a-f]{40} /);
  assert.match(step, /^ +pattern: real-app-journeys-shard-\*$/m);
  assert.match(step, /^ +path: \$\{\{ runner\.temp \}\}\/shards$/m);
  // A token or another run's id sends the download through the REST API (one call per artifact); merging folds the shards
  // into one folder, which the merge's per-shard loop can't read.
  assert.doesNotMatch(step, /github-token|run-id|merge-multiple|continue-on-error/);
  const merge = yml.slice(yml.indexOf('- name: Merge the shards'), yml.indexOf('- name: Scoreboard'));
  assert.doesNotMatch(merge, /shard-download\.mjs|GH_TOKEN/, 'the merge itself calls no GitHub API');
});
