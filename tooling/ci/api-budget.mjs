import { execFileSync } from 'node:child_process';
import { countCall } from './api-count.mjs';

export const BUDGET_MARK = "judge down: GitHub's hourly API budget is spent";
export const BUDGET_TITLE = 'judge down: GitHub API budget';

const toStderr = (line) => console.error(line);

const hhmm = (sec) => (Number.isFinite(sec) && sec > 0 ? new Date(sec * 1000).toISOString().slice(11, 16) : null);

export function budgetLine(resetSec) {
  const at = hhmm(Number(resetSec));
  return `${BUDGET_MARK}${at ? ` until ${at} UTC` : ''}: nothing to fix in this change; re-run the failed jobs once after the reset, don't push for it`;
}

export function isBudgetResponse(res) {
  if (!res || (res.status !== 403 && res.status !== 429)) return false;
  return String(res.headers?.get?.('x-ratelimit-remaining') ?? '') === '0' && !res.headers?.get?.('retry-after');
}

export function isBudgetText(text) {
  const s = String(text ?? '');
  return /API rate limit (?:already )?exceeded/i.test(s) && !/secondary rate limit/i.test(s);
}

export function httpMessage(path, res, detail = '') {
  const base = `GET ${path}: HTTP ${res.status}${detail ? ` ${detail}` : ''}`;
  return isBudgetResponse(res) ? `${base}; ${budgetLine(res.headers.get('x-ratelimit-reset'))}` : base;
}

export const titleFor = (message, fallback) => (String(message ?? '').includes(BUDGET_MARK) ? BUDGET_TITLE : fallback);

export const WAIT_ENV = 'API_BUDGET_WAIT_MIN';
export const RESET_SLACK_MS = 5_000;

export const RESET_MAX_MIN = 61;

export function resetWait(resetSec, { now = Date.now(), maxMin = Number(process.env[WAIT_ENV]) } = {}) {
  const reset = Number(resetSec) * 1000;
  if (!(maxMin > 0) || !Number.isFinite(reset) || reset <= 0) return null;
  const left = Math.max(0, reset - now);
  return left <= Math.max(maxMin, RESET_MAX_MIN) * 60_000 ? left + RESET_SLACK_MS : null;
}

export const waitLine = (ms, resetSec) => {
  const at = hhmm(Number(resetSec));
  return `${BUDGET_MARK}${at ? ` until ${at} UTC` : ''}: waiting ${Math.ceil(ms / 1000)}s for the reset, then asking once more`;
};

export async function afterReset(
  res,
  again,
  { sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, log = toStderr } = {},
) {
  if (!isBudgetResponse(res)) return res;
  const reset = res.headers.get('x-ratelimit-reset');
  const ms = resetWait(reset, { now: now() });
  if (ms === null) return res;
  log(`::notice title=${BUDGET_TITLE}::${waitLine(ms, reset)}`);
  await sleep(ms);
  return again();
}

export const ghReset = () =>
  Number(
    JSON.parse(execFileSync('gh', ['api', 'rate_limit'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))?.resources?.core?.reset,
  );

export function ghResetWait(stderr, { readReset = ghReset, ...opts } = {}) {
  if (!isBudgetText(stderr)) return null;
  let reset;
  try {
    reset = readReset();
  } catch {
    return null;
  }
  const ms = resetWait(reset, opts);
  return ms === null ? null : { ms, reset };
}

export const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function budgetRetry(call, { wait = pause, waitFor = ghResetWait, log = toStderr } = {}) {
  try {
    return call();
  } catch (e) {
    const w = waitFor(`${e?.stderr ?? ''}\n${e?.message ?? ''}`);
    if (!w) throw e;
    log(`::notice title=${BUDGET_TITLE}::${waitLine(w.ms, w.reset)}`);
    wait(w.ms);
    return call();
  }
}

export function isTransientServerText(text) {
  const s = String(text ?? '');
  return /\bHTTP 5(?:00|02|03|04)\b/i.test(s) || /\b(?:ECONNRESET|ETIMEDOUT|TLS handshake timeout|unexpected EOF)\b/i.test(s);
}

export function isReadOnlyGhArgs(args) {
  const list = Array.isArray(args) ? args.map(String) : [];
  if (list[0] !== 'api' || list.includes('graphql')) return false;
  for (let i = 1; i < list.length; i += 1) {
    const a = list[i];
    if (a === '-f' || a === '-F' || a === '--field' || a === '--raw-field' || a === '--input') return false;
    if (/^(?:--field=|--raw-field=|--input=)/.test(a)) return false;
    if (a === '-X' || a === '--method') {
      if (String(list[i + 1] ?? '').toUpperCase() !== 'GET') return false;
      i += 1;
      continue;
    }
    if (a.startsWith('--method=') && a.slice('--method='.length).toUpperCase() !== 'GET') return false;
  }
  return true;
}

const TRANSIENT_WAITS_MS = [1_000, 2_000, 4_000];

export function runGh(args, { exec = execFileSync, retry, transientWait = pause, maxTransient = 3, log = toStderr, ...opts } = {}) {
  const canRetry5xx = isReadOnlyGhArgs(args);
  try {
    return budgetRetry(() => {
      for (let attempt = 0; ; attempt += 1) {
        countCall();
        try {
          return exec('gh', args, { encoding: 'utf8', maxBuffer: 2 ** 28, stdio: ['ignore', 'pipe', 'pipe'], ...opts });
        } catch (e) {
          const text = `${e?.stderr ?? ''}\n${e?.message ?? ''}`;
          if (!canRetry5xx || attempt >= maxTransient || !isTransientServerText(text)) throw e;
          const ms = TRANSIENT_WAITS_MS[attempt] ?? TRANSIENT_WAITS_MS.at(-1);
          log(`::warning::transient GitHub server error on gh api (attempt ${attempt + 1}/${maxTransient}); retrying in ${ms}ms`);
          transientWait(ms);
        }
      }
    }, retry);
  } catch (e) {
    if (isBudgetText(`${e?.stderr ?? ''}\n${e?.message ?? ''}`)) log(`::warning title=${BUDGET_TITLE}::${budgetLine()}`);
    throw e;
  }
}

export function reportBudget(e, { readReset = ghReset, log = toStderr } = {}) {
  if (!isBudgetText(`${e?.stderr ?? ''}\n${e?.message ?? ''}`)) return false;
  let reset;
  try {
    reset = readReset();
  } catch {
    reset = null;
  }
  log(`::error title=${BUDGET_TITLE}::${budgetLine(reset)}`);
  return true;
}
