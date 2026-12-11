import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MAX = 300;
const KEY = /sk-ant-[A-Za-z0-9_-]+/g;

export function answerOf(text) {
  const t = String(text ?? '').trim();
  if (!t) return null;
  try {
    const one = JSON.parse(t);
    if (one && typeof one === 'object' && !Array.isArray(one)) return one;
  } catch {
  }
  let last = null;
  for (const line of t.split('\n')) {
    try {
      const o = JSON.parse(line);
      if (o && o.type === 'result') last = o;
    } catch {
    }
  }
  return last;
}

const ERROR_TEXT =
  /api error|limit|rate|overloaded|auth|credential|token|log ?in|invalid|expired|unauthori[sz]ed|forbidden|quota|credit|model|permission|network|timed? ?out|connect/i;
const errorText = (a) => (a.api_error_status != null || ERROR_TEXT.test(a.result)) && a.result.length <= MAX;

const clean = (s) => String(s).replace(KEY, 'sk-ant-***').replace(/\s+/g, ' ').trim().slice(0, MAX);

export const errLineOf = (err) =>
  String(err ?? '')
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l && [ERROR_TEXT, AUTH, USED_UP, BUSY, NETWORK].some((re) => re.test(l)))
    ?.slice(0, MAX) ?? '';

export function explain(text, code, err = '') {
  const a = answerOf(text);
  const e = errLineOf(err);
  const tail = e ? `; stderr: ${clean(e)}` : '';
  const head = `the reviewer CLI exited ${code}`;
  if (!a) {
    const raw = clean(text ?? '');
    return (raw ? `${head}; its output, not JSON: ${raw}` : `${head} and wrote no answer`) + tail;
  }
  const parts = ['subtype', 'is_error', 'api_error_status']
    .filter((k) => a[k] !== undefined && a[k] !== null)
    .map((k) => `${k}=${clean(JSON.stringify(a[k]))}`);
  if (typeof a.result === 'string' && a.result)
    parts.push(errorText(a) ? `result: ${clean(a.result)}` : `result: ${a.result.length} characters, not printed`);
  return (parts.length ? `${head}; ${parts.join('; ')}` : `${head}; the answer carries no error fields`) + tail;
}

const AUTH = /invalid (api |bearer )?key|authenticat|unauthori[sz]ed|oauth|expired|revoked|log ?in|credential|forbidden/i;
const USED_UP = /credit balance|quota|usage limit|(weekly|monthly|daily|session) limit|hit your .{0,20}limit|out of (extra )?usage/i;
const OVERLOAD = /overloaded|internal server error|service unavailable|bad gateway|gateway time/i;
const BUSY = new RegExp(`${OVERLOAD.source}|rate.?limit|too many requests`, 'i');
const NETWORK =
  /network|ECONN\w*|ENOTFOUND|EAI_AGAIN|socket hang up|timed? ?out|timeout|connection (error|refused|reset|closed)|fetch failed/i;
const DOWN_STATUS = { 401: 'key', 403: 'key', 408: 'busy', 429: 'limit', 500: 'busy', 502: 'busy', 503: 'busy', 504: 'busy', 529: 'busy' };

export const SIGN_IN_ACTION = 'sign-in or key renewal: a new CLAUDE_CODE_OAUTH_TOKEN in the ci-review environment';
export const RETRY_ACTION = 'none, retried on the next push';
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

export function resetOf(result, now = new Date()) {
  const m = /resets?\s+(?:at\s+)?([^·|\n]{1,40}?)\s*(?:\((UTC)\)|$|[.·|])/i.exec(String(result ?? ''));
  if (!m) return null;
  const said = m[1].trim().replace(/[,.]$/, '');
  const t = /^(?:([A-Za-z]{3})[a-z]*\s+(\d{1,2}),?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/i.exec(said);
  if (!m[2] || !t) return said;
  const hour = (Number(t[3]) % 12) + (t[5].toLowerCase() === 'pm' ? 12 : 0);
  const month = t[1] ? MONTHS.indexOf(t[1].toLowerCase()) : now.getUTCMonth();
  if (month < 0) return said;
  const day = t[2] ? Number(t[2]) : now.getUTCDate();
  let at = Date.UTC(now.getUTCFullYear(), month, day, hour, Number(t[4] ?? 0));
  if (!t[2] && at <= now.getTime()) at += 86_400_000;
  else if (at < now.getTime() - 2 * 86_400_000) at = Date.UTC(now.getUTCFullYear() + 1, month, day, hour, Number(t[4] ?? 0));
  const bali = new Date(at + 8 * 3_600_000);
  const hm = `${String(bali.getUTCHours()).padStart(2, '0')}:${String(bali.getUTCMinutes()).padStart(2, '0')}`;
  const mon = MONTHS[bali.getUTCMonth()];
  return `${mon[0].toUpperCase()}${mon.slice(1)} ${bali.getUTCDate()}, ${hm} Bali time (${said} UTC)`;
}

export function classify(text, code, now = new Date(), err = '') {
  const down = (cause, action, signIn = false) => ({ kind: 'down', cause, action, signIn });
  const e = errLineOf(err);
  const fromErr = () => {
    if (USED_UP.test(e)) {
      const reset = resetOf(e, now);
      return reset ? down('a usage limit', `wait for the reset at ${reset}`) : down('a used-up key', SIGN_IN_ACTION, true);
    }
    if (AUTH.test(e)) return down('a refused key', SIGN_IN_ACTION, true);
    if (BUSY.test(e)) return down('a limit or an overload', RETRY_ACTION);
    if (NETWORK.test(e)) return down('a network error', RETRY_ACTION);
    return null;
  };
  const a = answerOf(text);
  if (!a) {
    const raw = String(text ?? '').trim();
    if (!raw) return fromErr() ?? { kind: 'error', cause: 'no answer, and nothing on stderr that names an outage' };
    if (NETWORK.test(raw.slice(0, MAX))) return down('a network error', RETRY_ACTION);
    return fromErr() ?? { kind: 'error', cause: 'output that is not an answer' };
  }
  const result = typeof a.result === 'string' ? a.result : '';
  const sent = a.api_error_status != null;
  const status = DOWN_STATUS[Number(a.api_error_status)];
  const own = sent || (a.is_error === true && !String(a.subtype ?? '').startsWith('error_max') && errorText(a));
  const words = own ? result : '';
  const reset = sent ? resetOf(result, now) : null;
  if (sent && (USED_UP.test(words) || (status === 'limit' && reset)))
    return reset ? down('a usage limit', `wait for the reset at ${reset}`) : down('a used-up key', SIGN_IN_ACTION, true);
  if (status === 'key' || (sent && !status && AUTH.test(words))) return down('a refused key', SIGN_IN_ACTION, true);
  if (status === 'limit' || status === 'busy') return down('a limit or an overload', RETRY_ACTION);
  const errDown = a.is_error === true ? fromErr() : null;
  if (errDown) return errDown;
  if (OVERLOAD.test(words)) return down('a limit or an overload', RETRY_ACTION);
  if (NETWORK.test(words)) return down('a network error', RETRY_ACTION);
  return { kind: 'error', cause: 'an answer that is not an outage' };
}

export const KEY_CAUSES = ['a usage limit', 'a used-up key', 'a refused key'];

export const otherKey = (c) => c?.kind === 'down' && KEY_CAUSES.includes(c.cause);

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [file, code = '?', flag] = process.argv.slice(2);
  const read = (f) => (f && existsSync(f) ? readFileSync(f, 'utf8') : '');
  const text = read(file);
  const err = file ? read(`${file}.stderr`) : '';
  const c = classify(text, code, new Date(), err);
  if (flag === '--kind') console.log(c.kind);
  else if (flag === '--key') console.log(otherKey(c) ? 'other' : 'same');
  else {
    const line = explain(text, code, err);
    console.log(c.kind === 'down' ? `::warning::judge down (${c.cause}): ${line}. One action: ${c.action}` : `::error::${line}`);
    if (flag === '--outputs' && process.env.GITHUB_OUTPUT)
      appendFileSync(process.env.GITHUB_OUTPUT, `kind=${c.kind}\naction=${c.action ?? ''}\nline=${line}\nsign_in=${c.signIn === true}\n`);
  }
}
