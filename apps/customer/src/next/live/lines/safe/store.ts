/**
 * Per-account persisted SAFE MONEY preference & silence memory (`live/lines/safe/store.ts`).
 * Empty/unset by default for every account, strictly scoped by `accountScope` so nothing leaks across accounts.
 */
import type { Dec, Live, Time } from '../../../plug.ts';
import type { Line, Silence } from '../../../plug/lines.ts';
import type { SafeMoneySetting } from '../../../plug/safe-money.ts';
import { keeper, type Scope } from '../../kept.ts';
import { EMPTY_SILENCE, recordDismiss } from '../../../base/one-line.ts';
import { formatDec } from '../../risk/draft-impact.ts';
import { parseExactDec } from './target.ts';

const GROUPED_DEC = /^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;

export const EMPTY_SAFE_SETTING: SafeMoneySetting = {
  target: null,
  updatedAt: null,
  winHandledAt: null,
};

/**
 * Parse an exact non-negative safe-money figure (allowing unambiguous thousands separators like `"2,500.50"`
 * and optional leading `$`, while rejecting negatives, junk like `"1$2"`, or >18 decimals).
 */
export function parseSafeAmount(raw: string): bigint | null {
  const stripped = raw.trim().replace(/^\$\s*/, '');
  if (!stripped) return null;
  const clean = GROUPED_DEC.test(stripped) ? stripped.split(',').join('') : stripped;
  return parseExactDec(clean, true);
}

/** Normalize a persisted setting safely (corrupt storage falls back to unset rather than inventing a figure). */
export function normalizeSafeSetting(raw: Partial<SafeMoneySetting> | null | undefined): SafeMoneySetting {
  if (!raw || typeof raw !== 'object') return EMPTY_SAFE_SETTING;
  let target: Dec | null = null;
  if (raw.target !== null && raw.target !== undefined) {
    const parsed = typeof raw.target === 'string' ? parseSafeAmount(raw.target) : null;
    target = parsed === null ? null : formatDec(parsed);
  }
  const updatedAt = typeof raw.updatedAt === 'number' && Number.isFinite(raw.updatedAt) ? Math.trunc(raw.updatedAt) : null;
  const winHandledAt = typeof raw.winHandledAt === 'number' && Number.isFinite(raw.winHandledAt) ? Math.trunc(raw.winHandledAt) : null;
  return { target, updatedAt, winHandledAt };
}

export interface SafeMoneyStore extends Live<SafeMoneySetting> {
  readonly silence: Live<Silence>;
  /** Save a new safe-money figure (`>= 0`) or clear it (`null`). Returns `false` if invalid or account scope is unread. */
  setTarget(amount: Dec | null, now?: Time): boolean;
  /** Only the account service keeps pots, so only the store that saves there has them. */
  addPot?(name: string, amount: Dec, now?: Time): boolean;
  removePot?(id: string, now?: Time): boolean;
  /** Mark wins up to `at` handled so the same realized win is not offered again. */
  markWinHandled(at?: Time): void;
  /** Record dismissal of a line (3 ignores silence non-forced lines; `win` also marks win handled). */
  dismiss(line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>, now?: Time): void;
}

/** Per-account persisted safe-money store + silence memory, unset by default. */
export function createSafeMoneyStore(scope: Scope): SafeMoneyStore {
  const kept = keeper(scope, { visitor: false })<SafeMoneySetting>('safe-money', EMPTY_SAFE_SETTING);
  const keptSilence = keeper(scope, { visitor: false })<Silence>('safe-money-silence', EMPTY_SILENCE);

  const readSetting = (): SafeMoneySetting => {
    const cur = kept.read();
    return cur.is === 'known' || cur.is === 'old' ? normalizeSafeSetting(cur.value) : EMPTY_SAFE_SETTING;
  };

  return {
    read: kept.read,
    watch: kept.watch,
    silence: keptSilence,
    setTarget(amount, now = Date.now()) {
      if (scope.read() === null) return false;
      let canonical: Dec | null = null;
      if (amount !== null) {
        const parsed = parseSafeAmount(amount);
        if (parsed === null) return false;
        canonical = formatDec(parsed);
      }
      const cur = readSetting();
      kept.set({ ...cur, target: canonical, updatedAt: now });
      return true;
    },
    markWinHandled(at = Date.now()) {
      if (scope.read() === null) return;
      const cur = readSetting();
      const nextAt = cur.winHandledAt === null ? at : Math.max(cur.winHandledAt, at);
      kept.set({ ...cur, winHandledAt: nextAt });
    },
    dismiss(line, now = Date.now()) {
      if (scope.read() === null) return;
      const curSilence = keptSilence.read();
      const base = curSilence.is === 'known' || curSilence.is === 'old' ? curSilence.value : EMPTY_SILENCE;
      keptSilence.set(recordDismiss(base, line, now));
      if (line.moment === 'win') {
        const cur = readSetting();
        const nextAt = cur.winHandledAt === null ? now : Math.max(cur.winHandledAt, now);
        kept.set({ ...cur, winHandledAt: nextAt });
      }
    },
  };
}
