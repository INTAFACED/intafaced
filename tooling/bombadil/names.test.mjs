// `node --test tooling/bombadil/names.test.mjs`
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';

// Catches: a rule that names something another change took away (#23576). It falls over only in the rare moment it is there for, so no game tells.
test('the rules and the steps name only what is there', () => {
  const files = ['rules.ts', 'moves.ts', 'again.ts', 'ears.js'].map((file) => path.join(import.meta.dirname, file));
  const how =
    '--ignoreConfig --noEmit --allowJs --checkJs --allowImportingTsExtensions --noResolve --strict false --target esnext --types node';
  const tsc = path.resolve('node_modules/.bin/tsc');
  const { stdout, status } = spawnSync(tsc, [...how.split(' '), '--lib', 'esnext,dom,dom.iterable', ...files], { encoding: 'utf8' });
  assert.ok(status === 0 || /error TS\d+/.test(stdout), `tsc looked at nothing: ${stdout}`);
  assert.doesNotMatch(stdout, /error TS(5\d{3}|6\d{3}|18003)\b/, 'tsc takes its settings');
  // Only names: the types of a page that is read from outside are nobody's promise.
  assert.deepEqual(stdout.match(/^.*error TS(2304|2552|18004):.*$/gm) ?? [], []);
});
