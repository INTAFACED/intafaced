import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { SHARD_COUNT } from './ci-affected.mjs';
import {
  EVM_PACKAGES,
  NO_SERVICES,
  SPLIT,
  coverage,
  needsEvm,
  needsServices,
  plan,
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
  assert.ok(
    realShards.some((s) => !needsEvm(s)),
    'non-EVM shards skip Anvil',
  );
  for (const name of NO_SERVICES) {
    assert.ok(
      real.some((p) => p.name === name),
      `${name} is in NO_SERVICES but has no test script`,
    );
    assert.equal(EVM_PACKAGES.has(name), false, `${name} cannot be in both NO_SERVICES and EVM_PACKAGES`);
  }
  const wholeShards = realShards.filter((s) => !s.piece);
  assert.ok(
    wholeShards.some((s) => !needsServices(s)),
    'pure-unit whole packages pack into bare shards without Postgres/Redis/NATS',
  );
  assert.ok(
    wholeShards.some((s) => needsServices(s)),
    'service-needing whole packages stay in service shards',
  );
  for (const s of wholeShards) {
    const hasBare = s.names.some((name) => NO_SERVICES.has(name));
    const hasSvc = s.names.some((name) => !NO_SERVICES.has(name));
    assert.equal(hasBare && hasSvc, false, `whole shard must not mix NO_SERVICES and service packages: ${s.names.join(', ')}`);
  }
  const evmWholeShards = wholeShards.filter((s) => needsEvm(s));
  assert.equal(evmWholeShards.length, 1, 'whole EVM packages co-locate into a single EVM shard');
});

test('shardList and shardCount separate NO_SERVICES packages from service packages and co-locate EVM packages', () => {
  const free = new Set(['unit-a', 'unit-b', 'unit-c']);
  const evm = new Set(['evm-a', 'evm-b']);
  const pkgs = [
    { name: 'unit-a', weight: 40 },
    { name: 'unit-b', weight: 30 },
    { name: 'unit-c', weight: 20 },
    { name: 'svc-a', weight: 50 },
    { name: 'svc-b', weight: 40 },
    { name: 'evm-a', weight: 15 },
    { name: 'evm-b', weight: 10 },
  ];
  const count = shardCount(pkgs, {}, 70, { free, evm });
  assert.equal(count, 4);
  const shards = shardList(pkgs, count, {}, { free, evm, limit: 70 });
  assert.deepEqual(coverage(shards, pkgs), []);
  const bare = shards.filter((s) => !needsServices(s, free));
  const svc = shards.filter((s) => needsServices(s, free));
  assert.equal(bare.length, 2);
  assert.equal(svc.length, 2);
  for (const s of svc)
    assert.equal(
      s.names.some((n) => free.has(n)),
      false,
      'no free package mixed into a service shard',
    );
  assert.equal(svc.filter((s) => needsEvm(s, evm)).length, 1, 'EVM packages co-located into one service shard');
  // Single whole shard still covers everything without crashing.
  const one = shardList(pkgs, 1, {}, { free, evm, limit: 70 });
  assert.deepEqual(coverage(one, pkgs), []);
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

// Catches: a new package guessed from its number of files, so 29 slow ones were one job of 12 minutes for every change that reached it.
test('testPackages: a package nobody has measured counts as a slow one and is split, a measured one keeps its seconds', () => {
  const root = mkdtempSync(join(tmpdir(), 'test-shards-'));
  try {
    for (const [name, files] of [
      ['measured', 29],
      ['new', 29],
    ]) {
      const dir = join(root, 'services', name);
      mkdirSync(dir, { recursive: true });
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name, scripts: { test: 'vitest run' } }));
      for (let i = 0; i < files; i++) writeFileSync(join(dir, `${i}.test.ts`), '');
    }
    const found = testPackages(root, { measured: 9 });
    const seconds = Object.fromEntries(found.map((p) => [p.name, p.weight]));
    assert.equal(seconds.measured, 9);
    assert.ok(seconds.new >= 29 * 10, `the new one is taken for a slow one: ${seconds.new} s`);
    const split = splitOf(seconds);
    assert.equal(split.measured, undefined);
    assert.ok(split.new >= 4, `the new one runs in pieces: ${split.new}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
