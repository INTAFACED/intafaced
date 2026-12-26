/**
 * Pure arbitration, silence rules, press type guards, and the off-by-default `one-line` switch.
 * Lives in `base/` so `ui/` (Desk, Home, Phone), `base/command/` (ASK), and `live/lines/` share one implementation
 * without violating the layer wall (`wall.test.ts`).
 */
import type { Draft, Time } from '../plug.ts';
import type { Line, LinePress, Moment, MoneyMove, Open, Silence, Urgency } from '../plug/lines.ts';
import { cmp, isDec, sign } from './dec.ts';

/** Feature switch name from the shared plan; ON by default where the test-money marker is shown (beta), OFF everywhere else. */
export const ONE_LINE_SWITCH = 'one-line';
export const ONE_LINE_STORAGE_KEY = 'intafaced:switch:one-line';

/** Separate feature switch for "Which trade to shrink" (BEST CUT); stays OFF by default everywhere. */
export const BEST_CUT_SWITCH = 'best-cut';
export const BEST_CUT_STORAGE_KEY = 'intafaced:switch:best-cut';

/** Test-money DOM marker injected by `deployment/test-banner.mjs` (absent in `VITE_MONEY=real` builds). */
export const TEST_MONEY_MARKER_SELECTOR = '[data-money-mode="test"]';

export interface SwitchEnv {
  readonly doc?: Pick<Document, 'querySelector'> | null;
  readonly moneyMode?: string | undefined;
}

/** Ignored this many times, a line goes quiet — except when a forced close is near. */
export const SILENCE_AFTER = 3;

export const EMPTY_SILENCE: Silence = { ignored: {} };

/**
 * Exact urgency order when two moments want to speak at once:
 * forced close near -> unprotected trade -> day's limit -> safe money -> win.
 */
export const URGENCY_ORDER: readonly Urgency[] = ['forced', 'unprotected', 'day-limit', 'safe-money', 'win'];

const URGENCY_RANK: Readonly<Record<Urgency, number>> = {
  forced: 0,
  unprotected: 1,
  'day-limit': 2,
  'safe-money': 3,
  win: 4,
};

/** Default urgency tier for each moment when `line.urgency` is omitted. */
const MOMENT_URGENCY: Readonly<Record<Moment, Urgency>> = {
  open: 'forced',
  leave: 'unprotected',
  day: 'day-limit',
  loss: 'safe-money',
  before: 'safe-money',
  start: 'safe-money',
  win: 'win',
};

/** Tie-break order among moments sharing the same urgency tier (active risk before setup). */
const MOMENT_RANK: Readonly<Record<Moment, number>> = {
  open: 0,
  leave: 1,
  day: 2,
  loss: 3,
  before: 4,
  start: 5,
  win: 6,
};

function buildMoneyMode(): string | undefined {
  return typeof import.meta !== 'undefined' && import.meta.env ? import.meta.env.VITE_MONEY : undefined;
}

/**
 * True ONLY when the build is not real-money (`VITE_MONEY !== 'real'`) AND the page carries
 * the test-money marker (`[data-money-mode="test"]`). Always false in real-money mode.
 */
export function isTestMoneyPage(env: SwitchEnv = {}): boolean {
  const mode = env.moneyMode !== undefined ? env.moneyMode : buildMoneyMode();
  if ((mode ?? '').trim().toLowerCase() === 'real') return false;
  const doc = env.doc !== undefined ? env.doc : typeof document === 'undefined' ? null : document;
  if (!doc) return false;
  try {
    return doc.querySelector(TEST_MONEY_MARKER_SELECTOR) !== null;
  } catch {
    return false;
  }
}

function readExplicitSwitch(
  switchName: string,
  storageKey: string,
  search: string | undefined,
  storage: Pick<Storage, 'getItem'> | null | undefined,
): boolean | null {
  if (search) {
    const param = new URLSearchParams(search).get(switchName);
    if (param !== null) {
      const low = param.trim().toLowerCase();
      if (low === '0' || low === 'false' || low === 'off') return false;
      if (low === '' || low === '1' || low === 'true' || low === 'on') return true;
    }
  }
  if (!storage) return null;
  try {
    const stored = storage.getItem(storageKey)?.trim().toLowerCase();
    if (stored === '0' || stored === 'false' || stored === 'off') return false;
    if (stored === '1' || stored === 'true' || stored === 'on') return true;
  } catch {
    return null;
  }
  return null;
}

/**
 * Read the `one-line` feature switch.
 * - Explicit `?one-line=0|false|off` or `localStorage['intafaced:switch:one-line'] = '0'` turns it OFF.
 * - Explicit `?one-line=1|true|on` or `localStorage['intafaced:switch:one-line'] = '1'` turns it ON.
 * - Otherwise ON by default only where the app shows the test-money marker (`[data-money-mode="test"]`)
 *   and is not in real-money mode (`VITE_MONEY !== 'real'`); OFF everywhere else.
 */
export function oneLineOn(
  search: string | undefined = typeof location === 'undefined' ? undefined : location.search,
  storage: Pick<Storage, 'getItem'> | null | undefined = typeof localStorage === 'undefined' ? null : localStorage,
  env: SwitchEnv = {},
): boolean {
  const explicit = readExplicitSwitch(ONE_LINE_SWITCH, ONE_LINE_STORAGE_KEY, search, storage);
  if (explicit !== null) return explicit;
  return isTestMoneyPage(env);
}

/**
 * Read the separate `best-cut` ("Which trade to shrink") feature switch.
 * Stays OFF by default everywhere (including beta) until BEST CUT's sentence is ready.
 */
export function bestCutOn(
  search: string | undefined = typeof location === 'undefined' ? undefined : location.search,
  storage: Pick<Storage, 'getItem'> | null | undefined = typeof localStorage === 'undefined' ? null : localStorage,
): boolean {
  return readExplicitSwitch(BEST_CUT_SWITCH, BEST_CUT_STORAGE_KEY, search, storage) ?? false;
}

export const isOpen = (press: LinePress): press is Open => press !== null && 'open' in press;
export const isMoneyMove = (press: LinePress): press is MoneyMove =>
  press !== null && 'do' in press && (press.do === 'move' || press.do === 'send');
export const isDraft = (press: LinePress): press is Draft => press !== null && 'do' in press && press.do !== 'move' && press.do !== 'send';

/** Canonical urgency tier for a line. */
export const urgencyOf = (line: Pick<Line, 'moment' | 'urgency'>): Urgency => line.urgency ?? MOMENT_URGENCY[line.moment];

/**
 * Only the two moments that cannot wait may trigger an off-screen push notice:
 * a forced close that is near and a trade without protection. Never a push to trade.
 */
export const isUrgentNotice = (line: Pick<Line, 'moment' | 'urgency'>): boolean => {
  const tier = urgencyOf(line);
  return tier === 'forced' || tier === 'unprotected';
};

/**
 * On the desk, a single winning line routes to exactly one existing slot so two sentences never appear together:
 * - `'ticket'` (`.orderAction` above the order button): `before` and `day`
 * - `'positions'` (`AfterLine` above the positions): `open`, `leave`, `loss`, `win`, `start`
 */
export const deskSlotOf = (line: Pick<Line, 'moment'>): 'ticket' | 'positions' =>
  line.moment === 'before' || line.moment === 'day' ? 'ticket' : 'positions';

/**
 * True when a line has been silenced by 3+ ignores or an active dismissal window.
 * A forced-close line (`'forced'`) is NEVER silenced by ignores or dismissals.
 */
export function isSilenced(line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>, silence: Silence, now: Time): boolean {
  if (urgencyOf(line) === 'forced') return false;
  const byId = silence.ignored[line.id] ?? 0;
  const byMoment = silence.ignored[line.moment] ?? 0;
  if (Math.max(byId, byMoment) >= SILENCE_AFTER) return true;
  const quietUntil = silence.until?.[line.id];
  return quietUntil !== undefined && now < quietUntil;
}

/** Return a new `Silence` state with one more ignore recorded for `line.id`. Never silences `'forced'` in `isSilenced`. */
export function recordIgnore(silence: Silence, line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>): Silence {
  if (urgencyOf(line) === 'forced') return silence;
  return {
    ...silence,
    ignored: {
      ...silence.ignored,
      [line.id]: (silence.ignored[line.id] ?? 0) + 1,
    },
  };
}

/**
 * Record an explicit dismissal (for example pressing `[OK]` on a reached day limit).
 * Increments the ignore counter and, when `line.until` is in the future, quiets that line id until `line.until`.
 */
export function recordDismiss(silence: Silence, line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>, now: Time): Silence {
  if (urgencyOf(line) === 'forced') return silence;
  const next = recordIgnore(silence, line);
  if (line.until === null || line.until <= now) return next;
  return {
    ...next,
    until: {
      ...next.until,
      [line.id]: line.until,
    },
  };
}

/** Remove silence memory for one `id` (for example after the person resolves it). */
export function clearSilence(silence: Silence, id: string): Silence {
  if (!(id in silence.ignored) && !(silence.until && id in silence.until)) return silence;
  const ignored = { ...silence.ignored };
  delete ignored[id];
  const until = silence.until ? { ...silence.until } : undefined;
  if (until) delete until[id];
  return until && Object.keys(until).length > 0 ? { ignored, until } : { ignored };
}

/**
 * Structural honesty guard enforced by the arbitrator on every candidate:
 * - non-empty `id` and `words`
 * - not expired (`until === null || now < until`)
 * - `stake` is a valid non-negative exact `Dec`, and strictly positive unless `unread: true`
 * - every optional figure's `amount` is a valid exact `Dec`
 */
export function isValidLine(line: Line, now: Time): boolean {
  if (!line.id.trim() || !line.words.trim()) return false;
  if (line.until !== null && (!Number.isFinite(line.until) || now >= line.until)) return false;
  if (!isDec(line.stake)) return false;
  const stakeSign = sign(line.stake);
  if (line.unread ? stakeSign < 0 : stakeSign <= 0) return false;
  if (line.figures) {
    for (const fig of line.figures) {
      if (!isDec(fig.amount)) return false;
    }
  }
  return true;
}

/**
 * Deterministic ordering between two valid lines (negative means `a` speaks before `b`):
 * 1. Higher urgency tier (`forced` < `unprotected` < `day-limit` < `safe-money` < `win`)
 * 2. More pressing moment within the same tier (`loss` before `before` before `start`)
 * 3. Larger exact `Dec` `stake` (never floats)
 * 4. Deterministic `id` order so the same set of candidates always yields the same winner
 */
export function compareLines(a: Line, b: Line): -1 | 0 | 1 {
  const tierDiff = URGENCY_RANK[urgencyOf(a)] - URGENCY_RANK[urgencyOf(b)];
  if (tierDiff !== 0) return tierDiff < 0 ? -1 : 1;
  const momentDiff = MOMENT_RANK[a.moment] - MOMENT_RANK[b.moment];
  if (momentDiff !== 0) return momentDiff < 0 ? -1 : 1;
  const stakeDiff = cmp(b.stake, a.stake);
  if (stakeDiff !== 0) return stakeDiff < 0 ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * The one place that decides who speaks among candidate lines.
 * Returns at most ONE valid, unsilenced `Line`, or `null` when nothing is worth saying.
 */
export function chooseLine(candidates: readonly (Line | null | undefined)[], now: Time, silence: Silence = EMPTY_SILENCE): Line | null {
  let best: Line | null = null;
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (!isValidLine(candidate, now)) continue;
    if (isSilenced(candidate, silence, now)) continue;
    if (best === null || compareLines(candidate, best) < 0) best = candidate;
  }
  return best;
}
