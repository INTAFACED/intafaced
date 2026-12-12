import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

test('the scoreboard downloads its shards through the artifact service, never the API budget', () => {
  const yml = readFileSync(new URL('../../.github/workflows/real-app-journeys.yml', import.meta.url), 'utf8');
  const at = yml.indexOf('- name: Download the shards');
  assert.ok(at > 0, 'real-app-journeys.yml has a "Download the shards" step');
  const step = yml.slice(at, yml.indexOf('\n      - ', at + 1));
  assert.match(step, /uses: actions\/download-artifact@[0-9a-f]{40} /);
  assert.match(step, /^ +pattern: real-app-journeys-shard-\*$/m);
  assert.match(step, /^ +path: \$\{\{ runner\.temp \}\}\/shards$/m);
  assert.doesNotMatch(step, /github-token|run-id|merge-multiple|continue-on-error/);
  const merge = yml.slice(yml.indexOf('- name: Merge the shards'), yml.indexOf('- name: Scoreboard'));
  assert.doesNotMatch(merge, /shard-download\.mjs|GH_TOKEN/, 'the merge itself calls no GitHub API');
});
