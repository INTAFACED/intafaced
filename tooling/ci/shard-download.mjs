import { missingArtifact } from './journey-verdict.mjs';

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
