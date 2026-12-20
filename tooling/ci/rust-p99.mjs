#!/usr/bin/env node
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { NUMBERS } from './ceilings.mjs';
import { autoRevertOf } from './exact-revert.mjs';

const NAME = 'Rust p99';
const PORT = 45474;
const UPSTREAM = 45998;
const N = 18000;
const ROUNDS = 5;
export const EXPECT = {
  'auth.challenge': 200,
  health: 200,
  limitOrder: 503,
  'order.createTrigger': 200,
  'order.get': 404,
  'order.validate': 200,
  'orders.count': 200,
  quote: 200,
  routePreview: 200,
};

export function parse(out) {
  const rows = {};
  for (const m of String(out).matchAll(/^\S+\s+(\S+)\s+n=\s*(\d+)\s.*?p99=\s*(\d+)us.*?status=(.*)$/gm))
    rows[m[1]] = { n: Number(m[2]), p99: Number(m[3]), status: m[4].trim() };
  return rows;
}

export function wrong(rows) {
  const each = N / Object.keys(EXPECT).length;
  return Object.entries(EXPECT)
    .filter(([kind, code]) => rows[kind]?.status !== `{${code}: ${each}}`)
    .map(([kind, code]) => `${kind} answered ${rows[kind]?.status || 'nothing'}, not {${code}: ${each}}`);
}

export const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

export function verdict(p99s, max) {
  const n = median(p99s);
  return {
    n,
    line: `${NAME}: ${n.toLocaleString('en')} µs of ceiling ${max.toLocaleString('en')} µs (rounds: ${p99s.join(', ')} µs)`,
    over:
      n > max
        ? `${NAME}: ${n.toLocaleString('en')} µs is over its ceiling of ${max.toLocaleString('en')} µs (+${(n - max).toLocaleString('en')}): ${NUMBERS[NAME].fix}; the ceiling never rises (project-state#4696)`
        : null,
  };
}

async function answering(port) {
  for (let i = 0; i < 300; i++) {
    try {
      await fetch(`http://127.0.0.1:${port}/trpc/health`);
      return;
    } catch {
      await new Promise((r) => setTimeout(r, 100));
    }
  }
  throw new Error(`svc-dex did not answer on port ${port} within 30 s`);
}

async function main(argv) {
  const arg = (k) => (argv.includes(k) ? argv[argv.indexOf(k) + 1] : null);
  const [dex, drive, file] = ['--dex', '--drive', '--ceilings'].map(arg);
  const c = JSON.parse(readFileSync(file, 'utf8')).numbers?.[NAME];
  if (!c) return void console.log(`${file} holds no ${NAME} ceiling yet: nothing to judge by`);
  const requests = fileURLToPath(new URL('../bench/shadow/dex-requests.mjs', import.meta.url));
  const upstream = spawn(drive, ['--serve-upstream', String(UPSTREAM)], { stdio: 'ignore' });
  const p99s = [];
  try {
    for (let round = 1; round <= ROUNDS; round++) {
      const dir = mkdtempSync(join(tmpdir(), 'rust-p99-'));
      const svc = spawn(dex, [], {
        env: { ...process.env, DEX_ORDER_STORE_DIR: join(dir, 'orders'), HTTP_HOST: '127.0.0.1', HTTP_PORT: String(PORT) },
        stdio: ['ignore', 'ignore', 'inherit'],
      });
      try {
        await answering(PORT);
        const mix = join(dir, 'mix.jsonl');
        writeFileSync(
          mix,
          execFileSync('node', [requests, '--n', String(N), '--run', `${process.env.GITHUB_RUN_ID ?? Date.now()}${round}`], {
            maxBuffer: 1 << 28,
          }),
        );
        const out = execFileSync(drive, ['--requests', mix, '--target', `127.0.0.1:${PORT}`, '--warmup', '900'], {
          encoding: 'utf8',
          maxBuffer: 1 << 26,
        });
        console.log(`== round ${round}\n${out.trim()}`);
        const rows = parse(out);
        const bad = wrong(rows);
        if (bad.length || !Number.isFinite(rows.ALL?.p99)) {
          console.log(
            `::error title=Ceilings::${NAME}: the bench's calls did not answer as on main (${bad.join('; ') || 'no ALL line'}), so it measured nothing; a change to the calls' answers changes EXPECT in main's tooling/ci/rust-p99.mjs first`,
          );
          process.exitCode = 1;
          return;
        }
        p99s.push(rows.ALL.p99);
      } finally {
        if (svc.exitCode === null) await new Promise((r) => (svc.once('exit', r), svc.kill()));
      }
    }
  } finally {
    upstream.kill();
  }
  const v = verdict(p99s, c.max);
  console.log(v.line);
  if (!v.over) return;
  const git = (a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 1 << 28 });
  const restored = autoRevertOf(process.env, git(['rev-parse', 'HEAD']).trim(), git);
  if (restored)
    return void console.log(
      `main-bisect's automatic revert of ${restored.slice(0, 10)}: it restores ${restored.slice(0, 10)}^, so no reading holds it`,
    );
  console.log(`::error title=Ceilings::${v.over}`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main(process.argv.slice(2));
