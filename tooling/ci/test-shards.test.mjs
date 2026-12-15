import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SHARD_COUNT } from './ci-affected.mjs';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileWeights } from '../vitest/timed-shard.mjs';
import {
  EVM_PACKAGES,
  JAVA_MIN_SECONDS,
  JAVA_PACKAGES,
  NO_SERVICES,
  PIECE_SECONDS,
  SERVICE_PIECE_SECONDS,
  SPLIT,
  WHOLE_SHARD_SECONDS,
  coverage,
  needsEvm,
  needsJava,
  plan,
  readSeconds,
  shardCount,
  shardList,
  splitOf,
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

test('shardList: pieces after the whole packages, each piece alone in its shard', () => {
  const sp = shardList(pk, 4, { a: 2 });
  assert.ok(
    JSON.stringify(sp.map((s) => [s.names, s.piece])) ===
      JSON.stringify([
        [['b', 'd'], null],
        [['c', 'e'], null],
        [['a'], '1/2'],
        [['a'], '2/2'],
      ]),
    'a split package runs as its pieces, after the whole packages',
  );
  assert.ok(coverage(sp, pk).length === 0, 'the split covers every package once');
  let threw = false;
  try {
    shardList(pk, 2, { a: 2 });
  } catch {
    threw = true;
  }
  assert.ok(threw, 'too few shards for the pieces is refused, not an empty filter list');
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

test('splitOf: a package slower than the limit runs in as many pieces as bring each under it', () => {
  assert.deepEqual(splitOf({ a: 150, b: 151, c: 664, d: 10 }, 150), { b: 2, c: 5 });
  assert.deepEqual(splitOf({ '@intafaced/customer': 210, '@intafaced/svc-identity': 210, '@intafaced/svc-notify': 69 }, 70, 45), {
    '@intafaced/customer': 3,
    '@intafaced/svc-identity': 5,
  });
});

test('testPackages: weighed by measured seconds, an unmeasured package by its files at the measured rate', () => {
  const root = mkdtempSync(join(tmpdir(), 'test-shards-'));
  const pkg = (dir, name, files) => {
    mkdirSync(join(root, dir, 'src'), { recursive: true });
    writeFileSync(join(root, dir, 'package.json'), JSON.stringify({ name, scripts: { test: 'vitest run' } }));
    for (let i = 0; i < files; i += 1) writeFileSync(join(root, dir, 'src', `t${i}.test.ts`), '');
  };
  pkg('services/fast', 'fast', 9);
  pkg('services/new', 'new', 4);
  assert.deepEqual(testPackages(root, { fast: 200 }), [
    { name: 'fast', weight: 200 },
    { name: 'new', weight: 100 },
  ]);
});

test('the real measured seconds: every entry is a package with a test script, every piece fits the limit, the shards fit', () => {
  const seconds = readSeconds(ROOT);
  const real = testPackages(ROOT);
  assert.ok(Object.keys(seconds).length > 0, 'test-seconds.json holds the measured packages');
  for (const name of Object.keys(seconds))
    assert.ok(
      real.some((p) => p.name === name),
      `${name} is in test-seconds.json but has no test script; run node tooling/ci/test-seconds.mjs --write`,
    );
  for (const [name, pieces] of Object.entries(SPLIT)) {
    const cap = NO_SERVICES.has(name) ? PIECE_SECONDS : SERVICE_PIECE_SECONDS;
    assert.ok(seconds[name] / pieces <= cap, `${name}'s pieces fit ${cap} s`);
  }
  const pieces = Object.values(SPLIT).reduce((a, b) => a + b, 0);
  assert.ok(SHARD_COUNT > pieces, `SHARD_COUNT ${SHARD_COUNT} leaves shards for the whole packages beside ${pieces} pieces`);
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

test('the real shards: every whole-package shard is at or under WHOLE_SHARD_SECONDS', () => {
  const real = testPackages(ROOT);
  assert.equal(SHARD_COUNT, shardCount(real), 'the matrix is as wide as the measured seconds need');
  for (const [i, s] of shardList(real, SHARD_COUNT).entries())
    if (!s.piece) assert.ok(s.weight <= WHOLE_SHARD_SECONDS, `shard ${i + 1} weighs ${s.weight} s: ${s.names.join(' ')}`);
});

test('the past mistake: 30 shards on the refreshed seconds leave whole shards far over the limit, which the count refuses', () => {
  const real = testPackages(ROOT);
  const pieces = Object.values(SPLIT).reduce((a, b) => a + b, 0);
  if (pieces >= 30) {
    assert.throws(() => shardList(real, 30), /leave none for the packages outside SPLIT/);
    return;
  }
  if (30 - pieces >= shardCount(real) - pieces) return;
  const heaviest = Math.max(
    ...shardList(real, 30)
      .filter((s) => !s.piece)
      .map((s) => s.weight),
  );
  assert.ok(heaviest > WHOLE_SHARD_SECONDS, `a fixed 30 gives a whole shard of ${heaviest} s`);
});

test('test-file-seconds.json: measured files for every package run in pieces, each a number of ms', () => {
  const files = readFileWeights();
  const dirs = Object.keys(files);
  assert.ok(dirs.length >= Object.keys(SPLIT).length, `files measured for ${dirs.length} packages, ${Object.keys(SPLIT).length} split`);
  for (const [dir, byFile] of Object.entries(files)) {
    assert.ok(Object.keys(byFile).length > 0, `${dir} has measured files`);
    for (const [f, ms] of Object.entries(byFile)) assert.ok(Number.isInteger(ms) && ms >= 0, `${dir}/${f}: ${ms}`);
  }
});
