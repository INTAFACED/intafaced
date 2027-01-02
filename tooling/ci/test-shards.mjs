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

// A test job sets itself up for about 20 seconds, and longer when it has to build what changed, so it gets 20 to 25 seconds of
// tests: with less it would mostly set itself up. Machines are not short: up to 209 of our jobs ran at once on 27 December 2026,
// and nine in ten got one within 3 seconds. The seconds are the ones in test-seconds.json.
export const PIECE_SECONDS = 20;

export const WHOLE_SHARD_SECONDS = 25;

export const NO_SERVICES = new Set([
  '@intafaced/admin',
  '@intafaced/auth',
  '@intafaced/config',
  '@intafaced/contracts',
  '@intafaced/customer',
  '@intafaced/exchange-contract',
  '@intafaced/feature-kit',
  '@intafaced/feature-test-kit',
  '@intafaced/follow-contract',
  '@intafaced/follow-sum',
  '@intafaced/i18n',
  '@intafaced/invitation',
  '@intafaced/ledger-client',
  '@intafaced/conditions',
  '@intafaced/market-data',
  '@intafaced/market-reader',
  '@intafaced/money-contract',
  '@intafaced/money-math',
  '@intafaced/onchain-desk-contract',
  '@intafaced/onchain-desk-solidity',
  '@intafaced/partner-desk-contract',
  '@intafaced/payout-desk-contract',
  '@intafaced/get-paid-contract',
  '@intafaced/personal-pay-contract',
  '@intafaced/personal-pay-vault',
  '@intafaced/pretend-chain',
  '@intafaced/pretend-venue',
  '@intafaced/real-money-lock',
  '@intafaced/safe-regex',
  '@intafaced/savings-contract',
  '@intafaced/savings-pool',
  '@intafaced/service-kit',
  '@intafaced/spendable',
  '@intafaced/svc-edge',
  '@intafaced/strategy-lab-contract',
  // These start a Postgres of their own (packages/feature-test-kit), and svc-get-paid, svc-personal-pay, svc-savings and svc-onchain-desk an Anvil as well.
  '@intafaced/svc-follow',
  '@intafaced/svc-get-paid',
  '@intafaced/svc-money',
  '@intafaced/svc-onchain-desk',
  '@intafaced/svc-partner-desk',
  '@intafaced/svc-payout-desk',
  '@intafaced/svc-personal-pay',
  '@intafaced/svc-savings',
  '@intafaced/svc-strategy-lab',
  '@intafaced/svc-trader-record',
  '@intafaced/svc-ws',
  '@intafaced/telemetry',
  '@intafaced/trader-record-contract',
  '@intafaced/ui',
  '@intafaced/venue-contracts',
  '@intafaced/venue-hyperliquid',
  '@intafaced/venue-practice',
  '@intafaced/venue-sim',
  'intafaced-answers',
  'mobile',
]);

export function splitOf(seconds, limit = PIECE_SECONDS) {
  const out = {};
  for (const [name, s] of Object.entries(seconds)) if (s > limit) out[name] = Math.ceil(s / limit);
  return out;
}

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

// A package nobody has measured yet counts as a slow one, so it is split at once. Guessed from the others it was one job: 29 files of
// svc-partner-desk took 12 minutes in it, and every change that reached them waited.
export const UNMEASURED_FILE_SECONDS = 12;

export function testPackages(root = process.cwd(), seconds = readSeconds(root)) {
  const found = [];
  for (const g of GROUPS) {
    if (!existsSync(join(root, g))) continue;
    for (const d of readdirSync(join(root, g)).sort()) {
      const file = join(root, g, d, 'package.json');
      if (!existsSync(file)) continue;
      const pkg = JSON.parse(readFileSync(file, 'utf8'));
      if (!pkg.scripts?.test) continue;
      found.push({ name: pkg.name, weight: seconds[pkg.name] ?? (1 + countTestFiles(join(root, g, d))) * UNMEASURED_FILE_SECONDS });
    }
  }
  return found;
}

export const SPLIT = splitOf(Object.fromEntries(testPackages(ROOT).map((p) => [p.name, p.weight])));

export const needsServices = (shard, free = NO_SERVICES) => shard.names.some((name) => !free.has(name));

export const EVM_PACKAGES = new Set(['@intafaced/svc-protocol', '@intafaced/svc-indexer']);

export const needsEvm = (shard, evm = EVM_PACKAGES) => shard.names.some((name) => evm.has(name));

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

function packServiceGroup(packages, count, evm = EVM_PACKAGES, limit = WHOLE_SHARD_SECONDS) {
  if (count <= 1 || packages.length === 0) return plan(packages, count);
  const evmPkgs = packages.filter((p) => evm.has(p.name));
  const otherPkgs = packages.filter((p) => !evm.has(p.name));
  const evmWeight = evmPkgs.reduce((t, p) => t + p.weight, 0);
  if (evmPkgs.length <= 1 || evmWeight > limit || otherPkgs.length + 1 < count) return plan(packages, count);
  const evmNames = evmPkgs.map((p) => p.name).sort();
  const units = [
    ...otherPkgs.map((p) => ({ name: p.name, weight: p.weight, names: [p.name] })),
    { name: evmNames[0], weight: evmWeight, names: evmNames },
  ];
  const shards = Array.from({ length: count }, () => ({ weight: 0, names: [] }));
  const order = units.sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name));
  for (const u of order) {
    const lightest = shards.reduce((best, s) => (s.weight < best.weight ? s : best), shards[0]);
    lightest.weight += u.weight;
    lightest.names.push(...u.names);
  }
  for (const s of shards) s.names.sort();
  return shards;
}

function minShardsFor(pkgs, limit, packer = plan) {
  if (!pkgs.length) return 0;
  let n = Math.max(1, Math.ceil(pkgs.reduce((t, p) => t + p.weight, 0) / limit));
  while (n < pkgs.length && Math.max(...packer(pkgs, n).map((s) => s.weight)) > limit) n += 1;
  return n;
}

function allocateWholeShards(barePkgs, svcPkgs, whole, { evm = EVM_PACKAGES, limit = WHOLE_SHARD_SECONDS } = {}) {
  const svcPack = (pkgs, n) => packServiceGroup(pkgs, n, evm, limit);
  if (whole === 1) return plan([...barePkgs, ...svcPkgs], 1);
  const totalPkgs = barePkgs.length + svcPkgs.length;
  const lo = whole <= totalPkgs ? Math.max(1, whole - svcPkgs.length) : Math.min(barePkgs.length, whole - 1);
  const hi = Math.min(barePkgs.length, whole - 1);
  let best = null;
  for (let bareCount = lo; bareCount <= hi; bareCount += 1) {
    const svcCount = whole - bareCount;
    const bareShards = plan(barePkgs, bareCount);
    const svcShards = svcPack(svcPkgs, svcCount);
    const peak = Math.max(...bareShards.map((s) => s.weight), ...svcShards.map((s) => s.weight));
    if (!best || peak < best.peak) best = { peak, shards: [...bareShards, ...svcShards] };
  }
  return best.shards;
}

export function shardList(packages, count, split = SPLIT, { free = NO_SERVICES, evm = EVM_PACKAGES, limit = WHOLE_SHARD_SECONDS } = {}) {
  const pieces = packages
    .filter((p) => split[p.name])
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((p) => Array.from({ length: split[p.name] }, (_, i) => ({ weight: 0, names: [p.name], piece: `${i + 1}/${split[p.name]}` })));
  const whole = count - pieces.length;
  if (whole < 1) throw new Error(`${count} shards leave none for the packages outside SPLIT (${pieces.length} pieces)`);
  const wholePkgs = packages.filter((p) => !split[p.name]);
  const barePkgs = wholePkgs.filter((p) => free.has(p.name));
  const svcPkgs = wholePkgs.filter((p) => !free.has(p.name));
  const packed = (
    !barePkgs.length
      ? packServiceGroup(svcPkgs, whole, evm, limit)
      : !svcPkgs.length
        ? plan(barePkgs, whole)
        : allocateWholeShards(barePkgs, svcPkgs, whole, { evm, limit })
  ).map((s) => ({ ...s, piece: null }));
  return [...packed, ...pieces];
}

export function shardCount(packages, split = SPLIT, limit = WHOLE_SHARD_SECONDS, { free = NO_SERVICES, evm = EVM_PACKAGES } = {}) {
  const pieces = Object.entries(split)
    .filter(([name]) => packages.some((p) => p.name === name))
    .reduce((n, [, m]) => n + m, 0);
  const whole = packages.filter((p) => !split[p.name]);
  const barePkgs = whole.filter((p) => free.has(p.name));
  const svcPkgs = whole.filter((p) => !free.has(p.name));
  const svcPack = (pkgs, n) => packServiceGroup(pkgs, n, evm, limit);
  const wholeCount = !barePkgs.length && !svcPkgs.length ? 1 : minShardsFor(barePkgs, limit, plan) + minShardsFor(svcPkgs, limit, svcPack);
  return pieces + wholeCount;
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
