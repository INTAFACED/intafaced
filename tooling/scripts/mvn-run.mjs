import { spawnSync } from 'node:child_process';

const RESOLUTION_FAILURE = [
  /^\[ERROR\] Plugin \S+ or one of its dependencies could not be resolved/m,
  /^\[ERROR\] Failed to execute goal on project \S+: Could not resolve dependencies/m,
  /Could not (?:transfer|find) artifact \S+ (?:from|in)\b/,
  /was not found in \S+ during a previous attempt/,
];

export function isResolutionFailure(output) {
  const text = String(output ?? '');
  if (/Tests run: \d+/.test(text)) return false;
  return RESOLUTION_FAILURE.some((re) => re.test(text));
}

export const RETRY_WAIT_MS = 10_000;

const sleepSync = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function runMvnSync(mvn, args, { cwd, env, out, waitMs = RETRY_WAIT_MS, spawn = spawnSync, sleep = sleepSync, log } = {}) {
  const write = out === undefined ? (r) => (process.stdout.write(r.stdout ?? ''), process.stderr.write(r.stderr ?? '')) : out;
  const say = log ?? ((line) => process.stderr.write(`${line}\n`));
  for (let attempt = 1; ; attempt++) {
    const r = spawn(mvn, attempt === 1 ? args : ['-U', ...args], { cwd, env, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
    if (write) write(r);
    const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
    if (r.status === 0 || attempt === 2 || !isResolutionFailure(output)) return { ...r, attempts: attempt };
    say(`mvn could not resolve a plugin or dependency from the repository; trying once more with -U in ${waitMs / 1000} s (#8121)`);
    sleep(waitMs);
  }
}
