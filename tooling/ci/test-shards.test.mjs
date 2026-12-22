import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SHARD_COUNT } from './ci-affected.mjs';
import {
  EVM_PACKAGES,
  JAVA_MIN_SECONDS,
  JAVA_PACKAGES,
  SPLIT,
  coverage,
  needsEvm,
  needsJava,
  plan,
  shardCount,
  shardList,
  testPackages,
} from './test-shards.mjs';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

const pk = [
  { name: 'a', weight: 50 },
  { name: 'b', weight: 30 },
  { name: 'c', weight: 30 },
  { name: 'd', weight: 10 },
  { name: 'e', weight: 5 },
];

test('plan: every package once, deterministic, balanced', () => {
  const shards = plan(pk, 3);
  const all = shards.flatMap((s) => s.names).sort();
  assert.ok(JSON.stringify(all) === '["a","b","c","d","e"]', 'every package is in exactly one shard');
  assert.ok(JSON.stringify(plan(pk, 3)) === JSON.stringify(shards), 'the plan is deterministic');
  assert.ok(Math.max(...shards.map((s) => s.weight)) <= 50, 'no shard is heavier than the heaviest package here');
  assert.ok(plan(pk, 8).flatMap((s) => s.names).length === 5, 'more shards than packages still covers each once');
  assert.ok(
    plan([], 4).every((s) => s.names.length === 0),
    'an empty set gives empty shards',
  );
});

test('coverage: planted faults are each named', () => {
  const sp = shardList(pk, 4, { a: 2 });
  const names = (list) => list.map((s) => ({ ...s, names: [...s.names] }));
  const has = (list, text) => coverage(list, pk).some((p) => p.includes(text));
  const dropped = names(sp);
  dropped[0].names = ['b'];
  assert.ok(has(dropped, 'd is in no shard'), 'a dropped package fails');
  const twice = names(sp);
  twice[1].names.push('b');
  assert.ok(has(twice, 'b runs more than once'), 'a package in two shards fails');
  const lostPiece = names(sp).slice(0, 3);
  assert.ok(has(lostPiece, 'a runs pieces 1/2, not 1/2, 2/2'), 'a lost piece fails');
  const wholeAndPiece = names(sp);
  wholeAndPiece[0].names.push('a');
  assert.ok(has(wholeAndPiece, 'a runs more than once'), 'a split package also run whole fails');
  const empty = [...names(sp), { names: [], piece: null }];
  assert.ok(has(empty, 'has no package'), 'an empty shard fails');
});

test('the real workspace: shards are disjoint and together equal the set `pnpm test` runs', () => {
  const real = testPackages(ROOT);
  assert.ok(real.length > 0, 'the workspace has test packages');
  for (const name of Object.keys(SPLIT))
    assert.ok(
      real.some((p) => p.name === name),
      `${name} is in SPLIT but has no test script; take it out of SPLIT`,
    );
  const realShards = shardList(real, SHARD_COUNT);
  assert.ok(realShards.length === SHARD_COUNT, 'one shard per matrix entry');
  const problems = coverage(realShards, real);
  assert.ok(problems.length === 0, `the real shards: ${problems.join('; ')}`);
  for (const name of EVM_PACKAGES)
    assert.ok(
      realShards.some((s) => s.names.includes(name) && needsEvm(s)),
      `${name} gets EVM`,
    );
  for (const name of JAVA_PACKAGES) {
    assert.ok(
      realShards.some((s) => s.names.includes(name) && needsJava(s)),
      `${name} gets Java`,
    );
    const pkg = real.find((p) => p.name === name);
    assert.ok(pkg && pkg.weight >= JAVA_MIN_SECONDS, `${name} carries its Java/Maven weight floor (${JAVA_MIN_SECONDS} s)`);
  }
  assert.ok(
    realShards.some((s) => !needsEvm(s)),
    'non-EVM shards skip Anvil',
  );
  assert.ok(
    realShards.some((s) => !needsJava(s)),
    'non-Java shards skip Maven',
  );
});

test('shardCount: the whole packages get as many shards as keep each under the limit, beside one per piece', () => {
  const pkgs = [{ name: 'a', weight: 600 }, ...['b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map((name) => ({ name, weight: 50 }))];
  assert.equal(shardCount(pkgs, { a: 4 }, 100), 8);
  assert.equal(
    shardCount(
      ['p', 'q', 'r'].map((name) => ({ name, weight: 60 })),
      {},
      100,
    ),
    3,
  );
  assert.equal(shardCount([{ name: 'b', weight: 10 }], { gone: 3 }, 100), 1);
});
