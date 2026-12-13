import { test } from 'node:test';
import assert from 'node:assert/strict';
import fc from 'fast-check';
import { plan } from './pre-push-changed.mjs';

const WORD = /^[a-z][a-z0-9-]{0,10}$/;
const workspace = (dir) => ({ dir, json: { name: '@intafaced/x', scripts: { typecheck: 'tsc', test: 'vitest run' } } });

// Catches: the pre-push hook running a database test (x.pg., x.db. or svc-trade's x.sql. test) on a machine with no test database and refusing a push CI passes; types and lint can't see a file-name filter miss a naming style, and the example cases name only the styles known when they were written
test('a push never runs a database test beside or in its change, and still runs the plain test beside it', () => {
  fc.assert(
    fc.property(
      fc.constantFrom('services/svc-trade', 'services/svc-quant', 'packages/ledger-client', 'apps/admin'),
      fc.array(fc.stringMatching(WORD), { maxLength: 2 }),
      fc.stringMatching(WORD),
      fc.constantFrom('pg', 'db', 'sql'),
      fc.constantFrom('test', 'spec'),
      fc.constantFrom('ts', 'tsx', 'mts', 'mjs', 'js'),
      fc.boolean(),
      fc.boolean(),
      (dir, folders, name, store, kind, ext, plainBeside, changesTheDatabaseTest) => {
        const folder = [dir, 'src', ...folders].join('/');
        const databaseTest = `${name}.${store}.${kind}.${ext}`;
        const beside = [`${name}.ts`, databaseTest, ...(plainBeside ? [`${name}.test.ts`] : [])];
        const changed = [`${folder}/${changesTheDatabaseTest ? databaseTest : `${name}.ts`}`];
        const checks = plan({
          changed,
          present: changed,
          formatExts: [],
          registries: [],
          has: () => true,
          workspaces: [workspace(dir)],
          siblings: (d) => (d === folder ? beside : []),
        });
        const run = checks.filter((c) => c.id.startsWith('unit tests')).flatMap((c) => c.cmd.slice(2));
        const local = folder.slice(dir.length + 1);
        assert.ok(
          !run.includes(`${local}/${databaseTest}`),
          `${databaseTest} needs a test database, yet the push runs it: ${run.join(' ')}`,
        );
        assert.deepEqual(run, plainBeside && !changesTheDatabaseTest ? [`${local}/${name}.test.ts`] : []);
      },
    ),
    { endOnFailure: true },
  );
});
