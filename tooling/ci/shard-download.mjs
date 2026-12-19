import { execFileSync } from 'node:child_process';
import { closeSync, mkdirSync, openSync, realpathSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { runGh } from './api-budget.mjs';
import { missingArtifact } from './journey-verdict.mjs';
import { newestArtifacts } from './post-merge-trust.mjs';

export const SHARD = /^real-app-journeys-shard-/;

export const MAX_WAITS = 2;
export const MAX_WAIT_MS = 61 * 60_000;
export const PAUSES = [10_000, 30_000];

export function primaryLimit(stderr) {
  const s = String(stderr ?? '');
  return /API rate limit exceeded/i.test(s) && !/secondary rate limit/i.test(s);
}
export function refused(stderr) {
  return /HTTP 40[13]|HTTP 429|secondary rate limit|rate limit/i.test(String(stderr ?? '')) && !primaryLimit(stderr);
}

export function waitFor(reset, now, cap = MAX_WAIT_MS) {
  const ms = Math.max(0, reset * 1000 - now) + 5_000;
  return ms > cap ? null : ms;
}

export function downloadShards(io, { maxWaits = MAX_WAITS, pauses = PAUSES, deadline = Infinity } = {}) {
  let waits = 0;
  let others = 0;
  for (;;) {
    try {
      io.download();
      return { ok: true };
    } catch (e) {
      const said = String(e.stderr ?? e.message ?? '')
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .pop();
      if (missingArtifact(e.stderr)) {
        io.log(`no shard artifact to download: ${said}`);
        return { ok: true };
      }
      if (primaryLimit(e.stderr)) {
        if (waits >= maxWaits) return { ok: false, why: `still rate-limited after ${waits} wait(s) for the reset: ${said}` };
        let b;
        try {
          b = io.budget();
        } catch (e2) {
          return { ok: false, why: `rate-limited, and the reset couldn't be read: ${String(e2.message).split('\n')[0]}` };
        }
        const ms = waitFor(b.reset, io.now());
        if (ms === null || io.now() + ms > deadline)
          return { ok: false, why: `rate-limited until ${new Date(b.reset * 1000).toISOString()}, past this job's time: ${said}` };
        waits++;
        io.log(
          `rate-limited (${b.used} of ${b.limit} used, resets ${new Date(b.reset * 1000).toISOString()}): waiting ${Math.round(ms / 1000)} s, then asking again (wait ${waits} of ${maxWaits})`,
        );
        io.wait(ms);
        continue;
      }
      if (refused(e.stderr)) return { ok: false, why: `refused, not retried: ${said}` };
      if (others >= pauses.length) return { ok: false, why: `failed ${others + 1} times: ${said}` };
      io.log(`download failed (${said}): trying again in ${pauses[others] / 1000} s`);
      io.wait(pauses[others++]);
    }
  }
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export const pause = sleep;

export const api = (path) => JSON.parse(runGh(['api', path]));

export function unpack(repo, artifact, dir) {
  const zip = join(dir, 'a.zip');
  const out = openSync(zip, 'w');
  try {
    runGh(['api', `repos/${repo}/actions/artifacts/${artifact.id}/zip`], { stdio: ['ignore', out, 'pipe'] });
  } finally {
    closeSync(out);
  }
  execFileSync('sh', ['-c', 'unzip -qo "$1" -d "$2" && rm -f "$1" && find "$2" -type l -delete', 'sh', zip, dir], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
}

export function listArtifacts(repo, run, get = api) {
  const out = [];
  for (let page = 1; ; page++) {
    const res = get(`repos/${repo}/actions/runs/${run.id}/artifacts?per_page=100&page=${page}`);
    const batch = res?.artifacts ?? [];
    out.push(...batch);
    if (batch.length < 100 || (typeof res?.total_count === 'number' && out.length >= res.total_count)) break;
  }
  return out;
}

export function takeNewest(repo, run, dir, { list = listArtifacts, get = unpack, log = console.log } = {}) {
  const all = list(repo, run).filter((a) => SHARD.test(a.name) && !a.expired);
  const taken = [];
  for (const a of newestArtifacts(all)) {
    const older = all.find((b) => b.name === a.name && b.id > a.id);
    if (!older) continue;
    const into = join(dir, a.name);
    rmSync(into, { recursive: true, force: true });
    mkdirSync(into, { recursive: true });
    get(repo, a, into);
    log(`${a.name}: took the result of ${a.created_at} in place of the one of ${older.created_at}`);
    taken.push(a.name);
  }
  return taken;
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const [cmd, id, dir] = process.argv.slice(2);
  if (cmd !== 'newest' || !id || !dir) {
    console.error('usage: shard-download.mjs newest <run id> <shards dir>');
    process.exit(2);
  }
  try {
    const taken = takeNewest(process.env.GITHUB_REPOSITORY, { id }, dir);
    console.log(`shards whose newest result has the lower id: ${taken.length}`);
  } catch (e) {
    console.error(`::error::this re-run's newest results couldn't be read, so it is not judged on older ones: ${e.message}`);
    process.exit(1);
  }
}
