#!/usr/bin/env node
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const GROUPS = ['apps', 'services', 'packages', 'tooling'];
const ROOT = fileURLToPath(new URL('../../', import.meta.url));

export function readSeconds(root = ROOT) {
  const file = join(root, 'tooling/ci/test-seconds.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).seconds : {};
}

export const PIECE_SECONDS = 140;

export const SERVICE_PIECE_SECONDS = 100;

export const WHOLE_SHARD_SECONDS = 140;

export const NO_SERVICES = new Set(['@intafaced/customer', '@intafaced/admin']);

export function splitOf(seconds, limit = PIECE_SECONDS, serviceLimit = limit, free = NO_SERVICES) {
  const out = {};
  for (const [name, s] of Object.entries(seconds)) {
    if (s <= limit) continue;
    const cap = free.has(name) ? limit : Math.min(limit, serviceLimit);
    out[name] = Math.ceil(s / cap);
  }
  return out;
}

export const SPLIT = splitOf(readSeconds(), PIECE_SECONDS, SERVICE_PIECE_SECONDS);
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', '.next', '.turbo', 'coverage']);

function countTestFiles(dir) {
  let n = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) n += countTestFiles(join(dir, e.name));
    } else if (TEST_FILE.test(e.name)) n += 1;
  }
  return n;
}

export const JAVA_PACKAGES = new Set(['@intafaced/sbe-codec']);

export const JAVA_MIN_SECONDS = 45;

export function testPackages(root = process.cwd(), seconds = readSeconds(root)) {
  const found = [];
  for (const g of GROUPS) {
    if (!existsSync(join(root, g))) continue;
    for (const d of readdirSync(join(root, g)).sort()) {
      const file = join(root, g, d, 'package.json');
      if (!existsSync(file)) continue;
      const pkg = JSON.parse(readFileSync(file, 'utf8'));
      if (!pkg.scripts?.test) continue;
      found.push({ name: pkg.name, files: 1 + countTestFiles(join(root, g, d)) });
    }
  }
  const measured = found.filter((p) => seconds[p.name] !== undefined);
  const perFile =
    measured.reduce((n, p) => n + seconds[p.name], 0) /
      Math.max(
        1,
        measured.reduce((n, p) => n + p.files, 0),
      ) || 1;
  return found.map((p) => {
    const raw = seconds[p.name] ?? Math.round(p.files * perFile);
    return { name: p.name, weight: JAVA_PACKAGES.has(p.name) ? Math.max(raw, JAVA_MIN_SECONDS) : raw };
  });
}

export const needsServices = (shard, free = NO_SERVICES) => shard.names.some((name) => !free.has(name));

export const EVM_PACKAGES = new Set([
  '@intafaced/svc-protocol',
  '@intafaced/svc-indexer',
  '@intafaced/svc-pay',
  '@intafaced/svc-campaigns',
]);

export const needsEvm = (shard, evm = EVM_PACKAGES) => shard.names.some((name) => evm.has(name));

export const needsJava = (shard, java = JAVA_PACKAGES) => shard.names.some((name) => java.has(name));

export function plan(packages, count) {
  const shards = Array.from({ length: count }, () => ({ weight: 0, names: [] }));
  const order = [...packages].sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name));
  for (const p of order) {
    const lightest = shards.reduce((best, s) => (s.weight < best.weight ? s : best), shards[0]);
    lightest.weight += p.weight;
    lightest.names.push(p.name);
  }
  for (const s of shards) s.names.sort();
  return shards;
}

export function shardList(packages, count, split = SPLIT) {
  const pieces = packages
    .filter((p) => split[p.name])
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((p) => Array.from({ length: split[p.name] }, (_, i) => ({ weight: 0, names: [p.name], piece: `${i + 1}/${split[p.name]}` })));
  const whole = count - pieces.length;
  if (whole < 1) throw new Error(`${count} shards leave none for the packages outside SPLIT (${pieces.length} pieces)`);
  const packed = plan(
    packages.filter((p) => !split[p.name]),
    whole,
  ).map((s) => ({ ...s, piece: null }));
  return [...packed, ...pieces];
}

export function shardCount(packages, split = SPLIT, limit = WHOLE_SHARD_SECONDS) {
  const pieces = Object.entries(split)
    .filter(([name]) => packages.some((p) => p.name === name))
    .reduce((n, [, m]) => n + m, 0);
  const whole = packages.filter((p) => !split[p.name]);
  let n = Math.max(1, Math.ceil(whole.reduce((t, p) => t + p.weight, 0) / limit));
  while (n < whole.length && Math.max(...plan(whole, n).map((s) => s.weight)) > limit) n += 1;
  return pieces + n;
}

export function coverage(list, packages) {
  const problems = [];
  const known = new Map(packages.map((p) => [p.name, p]));
  const whole = new Map();
  const pieces = new Map();
  list.forEach((s, i) => {
    if (!s.names.length) problems.push(`shard ${i + 1} has no package`);
    if (s.piece && s.names.length !== 1) problems.push(`shard ${i + 1} runs piece ${s.piece} of ${s.names.length} packages`);
    for (const n of s.names) {
      if (!known.has(n)) problems.push(`${n} has no test script`);
      if (s.piece) pieces.set(n, [...(pieces.get(n) ?? []), s.piece]);
      else whole.set(n, (whole.get(n) ?? 0) + 1);
    }
  });
  for (const name of known.keys()) {
    const w = whole.get(name) ?? 0;
    const p = pieces.get(name) ?? [];
    if (w + p.length === 0) problems.push(`${name} is in no shard`);
    else if (w > 1 || (w && p.length)) problems.push(`${name} runs more than once`);
    else if (p.length) {
      const m = Number(p[0].split('/')[1]);
      const want = Array.from({ length: m }, (_, i) => `${i + 1}/${m}`);
      if (JSON.stringify([...p].sort((a, b) => parseInt(a) - parseInt(b))) !== JSON.stringify(want))
        problems.push(`${name} runs pieces ${p.join(', ')}, not ${want.join(', ')}`);
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--plan')) {
    const count = Number(args[args.indexOf('--plan') + 1]);
    shardList(testPackages(), count).forEach((s, i) =>
      console.log(`${i + 1}/${count} ${s.piece ? `piece ${s.piece}` : `weight ${s.weight}`}: ${s.names.join(' ')}`),
    );
  } else if (args.includes('--shard') || args.includes('--vitest-shard')) {
    const flag = args.includes('--shard') ? '--shard' : '--vitest-shard';
    const m = /^(\d+)\/(\d+)$/.exec(args[args.indexOf(flag) + 1] ?? '');
    if (!m || Number(m[1]) < 1 || Number(m[1]) > Number(m[2])) {
      console.error(`usage: test-shards.mjs ${flag} <i>/<n>`);
      process.exit(2);
    }
    const all = testPackages();
    const list = shardList(all, Number(m[2]));
    const problems = coverage(list, all);
    for (const name of Object.keys(SPLIT))
      if (!all.some((p) => p.name === name)) problems.push(`${name} is in SPLIT but has no test script`);
    if (problems.length) {
      for (const p of problems) console.error(`::error::the test shards do not run every package once: ${p}`);
      process.exit(1);
    }
    const shard = list[Number(m[1]) - 1];
    if (flag === '--shard') for (const name of shard.names) console.log(name);
    else if (shard.piece) console.log(shard.piece);
  } else {
    console.error('usage: test-shards.mjs --shard <i>/<n> | --vitest-shard <i>/<n> | --plan <n>');
    process.exit(2);
  }
}
