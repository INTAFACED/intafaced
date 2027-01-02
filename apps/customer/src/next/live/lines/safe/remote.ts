/**
 * Server-synced SAFE MONEY, Upcoming Bills, and Line Dismissals store (`money.safe` in `svc-identity`).
 *
 * Guarantees:
 * - Strictly scoped to the authenticated `userId`: never reads or writes another person's preference or legacy browser key.
 * - Exact decimal amounts end-to-end (`SafeMoneyPreferenceValue`).
 * - One-time migration from legacy per-browser `localStorage` keys (never overwrites newer or non-empty server data).
 * - Concurrent multi-device edits converge via `ifVersion` CAS + delta rebase (preserving independent target, bill, and dismissal edits).
 * - Honest unread/offline state: when offline or unreadable, exposes `{ is: 'unknown' }`, blocks blind overwrites, and never acts as if nothing were set.
 */
import { IDENTITY_PREFERENCES_GET, IDENTITY_PREFERENCES_SET } from '@intafaced/contracts/identity-preferences-procedures';
import {
  EMPTY_SAFE_MONEY_PREFERENCE,
  mergeSafeMoneyPreferences,
  SAFE_MONEY_BILL_ID_MAX,
  SAFE_MONEY_BILL_NAME_MAX,
  SAFE_MONEY_MAX_BILLS,
  SAFE_MONEY_MAX_POTS,
  SAFE_MONEY_MAX_SILENCE_KEYS,
  SAFE_MONEY_NAMESPACE,
  SAFE_MONEY_POT_NAME_MAX,
  safeMoneyPreferenceSchema,
  safeMoneyRequestId,
  type SafeMoneyBill,
  type SafeMoneyPot,
  type SafeMoneyPreference,
  type SafeMoneyPreferenceValue,
  withPots,
  withTarget,
} from '@intafaced/contracts/safe-money-preferences';
import { z } from 'zod';
import { CONFLICT } from '../../../../features/watchlists/rebase.ts';
import { joinSharedRecord } from '../../../../features/watchlists/shared-record.ts';
import { callAs, type ApiClient, type ApiResult } from '../../../../shared/api.ts';
import { EMPTY_SILENCE, recordDismiss, urgencyOf, withoutOldTrades } from '../../../base/one-line.ts';
import type { Bill, Dec, Known, Live, Time } from '../../../plug.ts';
import type { Line, Silence } from '../../../plug/lines.ts';
import type { SafeMoneySetting } from '../../../plug/safe-money.ts';
import { normalizeBills } from '../../risk/bills.ts';
import { derive, has, map, type Answer, type Get, type Store } from '../../store.ts';
import { formatDec } from '../../risk/draft-impact.ts';
import { parseSafeAmount, type SafeMoneyStore } from './store.ts';

export type SafeMoneyRecord = Pick<SafeMoneyPreference, 'version' | 'value'>;

export interface LegacyStorageLike {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export interface SharedRecordSeat {
  tellOtherTabs(version: number): void;
  leave(): void;
}

export interface SafeMoneyRemoteDeps {
  readonly api: () => ApiClient;
  readonly userId: Store<string | null>;
  readonly read: (user: string) => Store<Answer<SafeMoneyRecord>>;
  readonly again: (user: string) => void;
  readonly legacyBox?: LegacyStorageLike | null;
  readonly shared?: (key: string, onChange: () => void, onCrossTab: () => void) => SharedRecordSeat;
  readonly now?: () => Time;
  readonly maxRetries?: number;
}

export interface SafeMoneyRemote {
  readonly store: Omit<SafeMoneyStore, 'silence'> & {
    readonly silence: Live<Silence> & { set(next: Silence): void };
    readonly dayOffered: Live<boolean> & { set(next: boolean): void };
  };
  readonly bills: Live<readonly Bill[]> & { set(next: readonly Bill[]): void };
  readonly saveError: Live<string | null>;
  readonly retry: () => void;
  /** Resolves once all currently queued writes/migrations have settled (useful in tests). */
  readonly flush: () => Promise<void>;
}

const DAY_MS = 86_400_000;
const MIGRATED_PREFIX = 'intafaced.next.migrated.money-safe.v1.';
const SAVE_FAILED_WORDS = 'That wasn’t saved. Check your connection and try again.';
const UNREAD_WORDS = 'Your safe money and bills can’t be read right now.';

const storedSchema = safeMoneyPreferenceSchema.extend({ outcome: z.literal('stored') });

/** Read the authenticated person's `money.safe` preference record from `svc-identity`. */
export const readSafeMoney = (api: ApiClient, signal?: AbortSignal): Promise<ApiResult<SafeMoneyRecord>> =>
  callAs(api, IDENTITY_PREFERENCES_GET, { namespace: SAFE_MONEY_NAMESPACE }, safeMoneyPreferenceSchema, { signal });

type SafeMoneyOp =
  | { readonly kind: 'setTarget'; readonly target: Dec | null; readonly at: Time }
  | { readonly kind: 'addPot'; readonly pot: SafeMoneyPot; readonly at: Time }
  | { readonly kind: 'removePot'; readonly id: string; readonly at: Time }
  | { readonly kind: 'winHandled'; readonly at: Time }
  | { readonly kind: 'billsDiff'; readonly upserts: readonly SafeMoneyBill[]; readonly removedIds: readonly string[]; readonly now: Time }
  | {
      readonly kind: 'silenceDelta';
      readonly ignoreIncrements: Readonly<Record<string, number>>;
      readonly until: Readonly<Record<string, Time>>;
      readonly now: Time;
    }
  | { readonly kind: 'dayOffered' }
  | {
      readonly kind: 'dismiss';
      readonly line: Pick<Line, 'id' | 'moment' | 'until' | 'urgency'>;
      readonly now: Time;
    }
  | { readonly kind: 'migrate'; readonly legacy: SafeMoneyPreferenceValue; readonly now: Time };

function toPreferenceBills(
  list: readonly Bill[],
  now: Time,
  stampUpdatedAt: number = Math.max(0, Math.trunc(now)),
): readonly SafeMoneyBill[] {
  const clean = normalizeBills(list, now);
  return clean.slice(0, SAFE_MONEY_MAX_BILLS).map((b): SafeMoneyBill => ({
    id: b.id.slice(0, SAFE_MONEY_BILL_ID_MAX),
    name: b.name.slice(0, SAFE_MONEY_BILL_NAME_MAX),
    amount: b.amount,
    dueAt: Math.max(0, Math.trunc(b.dueAt ?? now + b.dueDays * DAY_MS)),
    ...(b.locked ? { locked: true } : {}),
    updatedAt: Math.max(0, Math.trunc(stampUpdatedAt)),
  }));
}

function fromPreferenceBills(list: readonly SafeMoneyBill[], now: Time): readonly Bill[] {
  return list.map((b) => ({
    id: b.id,
    name: b.name,
    amount: b.amount,
    dueAt: b.dueAt,
    dueDays: Math.ceil((b.dueAt - now) / DAY_MS),
    ...(b.locked ? { locked: true } : {}),
  }));
}

function sameBillFields(a: SafeMoneyBill, b: SafeMoneyBill): boolean {
  return a.id === b.id && a.name === b.name && a.amount === b.amount && a.dueAt === b.dueAt && Boolean(a.locked) === Boolean(b.locked);
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

/** A figure that was just set, later than the one before it, also where this device's clock is behind. */
function setNow(
  latest: SafeMoneyPreferenceValue,
  figure: Pick<SafeMoneyPreferenceValue, 'target' | 'pots'>,
  now: Time,
): SafeMoneyPreferenceValue {
  const at = Math.max(0, Math.trunc(now)),
    { pots: _, ...rest } = latest;
  return {
    ...rest,
    ...figure,
    targetUpdatedAt: latest.targetUpdatedAt !== null && at <= latest.targetUpdatedAt ? latest.targetUpdatedAt + 1 : at,
  };
}

function applySafeMoneyOp(latest: SafeMoneyPreferenceValue, op: SafeMoneyOp): SafeMoneyPreferenceValue {
  switch (op.kind) {
    case 'setTarget':
      return setNow(latest, withTarget(op.target, latest.pots), op.at);
    case 'addPot': {
      const others = (latest.pots ?? []).filter((p) => p.id !== op.pot.id);
      return others.length < SAFE_MONEY_MAX_POTS ? setNow(latest, withPots(latest.target, [...others, op.pot]), op.at) : latest;
    }
    case 'removePot':
      return setNow(
        latest,
        withPots(
          latest.target,
          (latest.pots ?? []).filter((p) => p.id !== op.id),
        ),
        op.at,
      );
    case 'winHandled': {
      const at = Math.max(0, Math.trunc(op.at));
      const winHandledAt = latest.winHandledAt === null ? at : Math.max(latest.winHandledAt, at);
      return { ...latest, winHandledAt };
    }
    case 'billsDiff': {
      const ts = Math.max(0, Math.trunc(op.now));
      const nextRemoved: Record<string, number> = { ...latest.removedBills };
      const byId = new Map<string, SafeMoneyBill>(latest.bills.map((b) => [b.id, b]));
      for (const id of op.removedIds) {
        byId.delete(id);
        nextRemoved[id] = Math.max(nextRemoved[id] ?? 0, ts);
      }
      for (const bill of op.upserts) {
        byId.set(bill.id, { ...bill, updatedAt: Math.max(bill.updatedAt ?? ts, ts) });
        delete nextRemoved[bill.id];
      }
      const patch: SafeMoneyPreferenceValue = {
        target: null,
        targetUpdatedAt: null,
        winHandledAt: null,
        bills: [...byId.values()],
        ...(Object.keys(nextRemoved).length > 0 ? { removedBills: nextRemoved } : {}),
        silence: { ignored: {} },
        dayOffered: false,
      };
      // Reuse mergeSafeMoneyPreferences for deterministic sorting, tombstone pruning, and cap enforcement.
      const merged = mergeSafeMoneyPreferences(
        { ...latest, bills: [...byId.values()], ...(Object.keys(nextRemoved).length > 0 ? { removedBills: nextRemoved } : {}) },
        patch,
        ts,
      );
      return {
        ...latest,
        bills: merged.bills,
        ...(merged.removedBills ? { removedBills: merged.removedBills } : {}),
      };
    }
    case 'silenceDelta': {
      const counted: Record<string, number> = { ...latest.silence.ignored };
      for (const [k, inc] of Object.entries(op.ignoreIncrements)) {
        if (inc > 0) counted[k] = Math.min(1_000_000, (counted[k] ?? 0) + inc);
      }
      const ignored = withoutOldTrades(counted, SAFE_MONEY_MAX_SILENCE_KEYS, op.ignoreIncrements);
      const until: Record<string, number> = { ...latest.silence.until };
      for (const [k, ts] of Object.entries(op.until)) {
        if (ts > op.now) until[k] = Math.max(until[k] ?? 0, ts);
      }
      const patch: SafeMoneyPreferenceValue = {
        ...EMPTY_SAFE_MONEY_PREFERENCE,
        silence: Object.keys(until).length > 0 ? { ignored, until } : { ignored },
      };
      // `ignored` already holds what was there, without the trades that made room: merged with that again, they would be back.
      const merged = mergeSafeMoneyPreferences({ ...latest, silence: { ...latest.silence, ignored: {} } }, patch, op.now);
      return { ...latest, silence: merged.silence };
    }
    case 'dayOffered':
      return latest.dayOffered ? latest : { ...latest, dayOffered: true };
    case 'dismiss': {
      const nextSilence = recordDismiss(latest.silence, op.line, op.now);
      let next: SafeMoneyPreferenceValue = {
        ...latest,
        silence: mergeSafeMoneyPreferences(latest, { ...EMPTY_SAFE_MONEY_PREFERENCE, silence: nextSilence }, op.now).silence,
      };
      if (op.line.moment === 'win') {
        const at = Math.max(0, Math.trunc(op.now));
        next = { ...next, winHandledAt: next.winHandledAt === null ? at : Math.max(next.winHandledAt, at) };
      }
      if (op.line.id === 'day:offer') {
        next = { ...next, dayOffered: true };
      }
      return next;
    }
    case 'migrate':
      return mergeSafeMoneyPreferences(latest, op.legacy, op.now);
  }
}

function isEmptyPreference(v: SafeMoneyPreferenceValue): boolean {
  return (
    v.target === null &&
    v.targetUpdatedAt === null &&
    v.winHandledAt === null &&
    v.bills.length === 0 &&
    Object.keys(v.silence.ignored).length === 0 &&
    (!v.silence.until || Object.keys(v.silence.until).length === 0) &&
    !v.dayOffered
  );
}

function sanitizeLegacySilence(raw: unknown): Silence {
  if (!raw || typeof raw !== 'object') return EMPTY_SILENCE;
  const obj = raw as { ignored?: unknown; until?: unknown };
  const ignored: Record<string, number> = {};
  if (obj.ignored && typeof obj.ignored === 'object') {
    for (const [k, v] of Object.entries(obj.ignored as Record<string, unknown>)) {
      if (k.length >= 1 && k.length <= 120 && typeof v === 'number' && Number.isFinite(v) && v > 0) {
        ignored[k] = Math.min(1_000_000, Math.trunc(v));
      }
    }
  }
  const until: Record<string, number> = {};
  if (obj.until && typeof obj.until === 'object') {
    for (const [k, v] of Object.entries(obj.until as Record<string, unknown>)) {
      if (k.length >= 1 && k.length <= 120 && typeof v === 'number' && Number.isFinite(v) && v > 0) {
        until[k] = Math.trunc(v);
      }
    }
  }
  return Object.keys(until).length > 0 ? { ignored, until } : { ignored };
}

export type LegacyReadResult = { readonly ok: true; readonly value: SafeMoneyPreferenceValue | null } | { readonly ok: false };

/**
 * Scan legacy browser `localStorage` keys belonging strictly to THIS authenticated `userId`
 * (`intafaced.next.<userId>:...`). Never reads keys belonging to another user or to visitors.
 *
 * Legacy bills carry `updatedAt: 0` so they can never resurrect a bill already deleted on the server.
 * Malformed or null legacy targets are skipped so corrupt browser data can never clear a valid server target.
 */
export function readLegacyBrowserSafeMoney(userId: string, box: LegacyStorageLike | null | undefined, now: Time): LegacyReadResult {
  if (!box) return { ok: true, value: null };
  const userPrefix = `intafaced.next.${userId}:`.toLowerCase();
  let acc: SafeMoneyPreferenceValue = EMPTY_SAFE_MONEY_PREFERENCE;
  let foundAny = false;
  try {
    const len = box.length;
    for (let i = 0; i < len; i += 1) {
      const key = box.key(i);
      if (!key || !key.toLowerCase().startsWith(userPrefix)) continue;
      const raw = box.getItem(key);
      if (raw === null) continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        continue;
      }
      if (key.endsWith('.safe-money') && parsed && typeof parsed === 'object') {
        const obj = parsed as { target?: unknown; updatedAt?: unknown; winHandledAt?: unknown };
        const parsedTarget = typeof obj.target === 'string' ? parseSafeAmount(obj.target) : null;
        const target = parsedTarget !== null ? formatDec(parsedTarget) : null;
        const targetUpdatedAt =
          target !== null
            ? typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
              ? Math.max(0, Math.trunc(obj.updatedAt))
              : 0
            : null;
        const winHandledAt =
          typeof obj.winHandledAt === 'number' && Number.isFinite(obj.winHandledAt) ? Math.max(0, Math.trunc(obj.winHandledAt)) : null;
        if (target !== null || winHandledAt !== null) {
          foundAny = true;
          acc = mergeSafeMoneyPreferences(
            acc,
            {
              ...EMPTY_SAFE_MONEY_PREFERENCE,
              target,
              targetUpdatedAt,
              winHandledAt,
            },
            now,
          );
        }
      } else if (key.endsWith('.upcoming-bills') && Array.isArray(parsed)) {
        // Legacy bills had no per-bill updatedAt: stamp 0 so any server deletion tombstone (> 0) wins.
        // Skip malformed rows (e.g. null) so one bad entry never blocks migrating a valid safe-money target.
        try {
          const validRaw = parsed.filter((item): item is Bill => Boolean(item && typeof item === 'object'));
          const bills = toPreferenceBills(validRaw, now, 0);
          if (bills.length > 0) {
            foundAny = true;
            acc = mergeSafeMoneyPreferences(acc, { ...EMPTY_SAFE_MONEY_PREFERENCE, bills: [...bills] }, now);
          }
        } catch {
          continue;
        }
      } else if (key.endsWith('.safe-money-silence') || key.endsWith('.one-line-silence')) {
        const sil = sanitizeLegacySilence(parsed);
        if (Object.keys(sil.ignored).length > 0 || (sil.until && Object.keys(sil.until).length > 0)) {
          foundAny = true;
          acc = mergeSafeMoneyPreferences(acc, { ...EMPTY_SAFE_MONEY_PREFERENCE, silence: sil }, now);
        }
      } else if (key.endsWith('.one-line-day-offered') && parsed === true) {
        foundAny = true;
        acc = mergeSafeMoneyPreferences(acc, { ...EMPTY_SAFE_MONEY_PREFERENCE, dayOffered: true }, now);
      }
    }
  } catch {
    return { ok: false };
  }
  return { ok: true, value: foundAny && !isEmptyPreference(acc) ? acc : null };
}

export function createSafeMoneyRemote(deps: SafeMoneyRemoteDeps): SafeMoneyRemote {
  const clock = deps.now ?? Date.now;
  const maxRetries = Math.max(2, deps.maxRetries ?? 5);
  const shared = deps.shared ?? joinSharedRecord;
  const legacyBox: LegacyStorageLike | null =
    deps.legacyBox !== undefined ? deps.legacyBox : typeof localStorage === 'undefined' ? null : localStorage;

  /** Newest server record seen or written for the current user. */
  let newest: { user: string; version: number; value: SafeMoneyPreferenceValue; at: number } | null = null;
  /** Optimistic in-flight edits for the current user. */
  let unsaved: Array<{ user: string; op: SafeMoneyOp }> = [];
  let lastSaveError: { user: string; words: string } | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  const migratingUsers = new Set<string>();
  const migrationBackoffUntil = new Map<string, number>();
  const migrationFailures = new Map<string, number>();
  const MIGRATION_MAX_RETRIES = 3;
  const MIGRATION_BACKOFF_MS = 60_000;

  const watchers = new Set<() => void>();
  let stamp = {};
  const local: Store<object> = {
    read: () => stamp,
    watch: (onChange) => {
      watchers.add(onChange);
      return () => void watchers.delete(onChange);
    },
  };
  const tell = () => {
    stamp = {};
    for (const watcher of watchers) watcher();
  };

  const migratedKeyOf = (user: string): string => `${MIGRATED_PREFIX}${user.toLowerCase()}`;
  const isMigrated = (user: string): boolean => {
    if (!legacyBox) return true;
    try {
      return legacyBox.getItem(migratedKeyOf(user)) === '1';
    } catch {
      return true;
    }
  };
  const markMigrated = (user: string): void => {
    if (!legacyBox) return;
    try {
      legacyBox.setItem(migratedKeyOf(user), '1');
    } catch {
      // ignore quota/private-mode errors
    }
  };

  function maybeMigrate(user: string, serverVersion: number, serverValue: SafeMoneyPreferenceValue | null): void {
    if (migratingUsers.has(user) || isMigrated(user)) return;
    const now = clock();
    const retryAfter = migrationBackoffUntil.get(user) ?? 0;
    const failures = migrationFailures.get(user) ?? 0;
    if (failures >= MIGRATION_MAX_RETRIES || now < retryAfter) return;
    const scan = readLegacyBrowserSafeMoney(user, legacyBox, now);
    if (!scan.ok) return;
    const legacy = scan.value;
    if (!legacy) {
      markMigrated(user);
      return;
    }
    const base = serverValue ?? EMPTY_SAFE_MONEY_PREFERENCE;
    const merged = mergeSafeMoneyPreferences(base, legacy, now);
    if (canonicalJson(merged) === canonicalJson(base)) {
      markMigrated(user);
      return;
    }
    migratingUsers.add(user);
    const entry = { user, op: { kind: 'migrate', legacy, now } as SafeMoneyOp };
    unsaved = [...unsaved, entry];
    const start = { version: serverVersion, value: base };
    const run = queue
      .then(async () => {
        if (deps.userId.read() !== user) return;
        const ok = await writeWithRebase(user, entry.op, start);
        if (ok) {
          migrationFailures.delete(user);
          migrationBackoffUntil.delete(user);
          markMigrated(user);
        } else {
          const nextFailures = (migrationFailures.get(user) ?? 0) + 1;
          migrationFailures.set(user, nextFailures);
          migrationBackoffUntil.set(user, clock() + MIGRATION_BACKOFF_MS * nextFailures);
        }
      })
      .catch(() => {
        const nextFailures = (migrationFailures.get(user) ?? 0) + 1;
        migrationFailures.set(user, nextFailures);
        migrationBackoffUntil.set(user, clock() + MIGRATION_BACKOFF_MS * nextFailures);
      })
      .finally(() => {
        migratingUsers.delete(user);
        unsaved = unsaved.filter((one) => one !== entry);
        tell();
      });
    queue = run;
  }

  function record(get: Get, user: string): Answer<{ version: number; value: SafeMoneyPreferenceValue }> {
    get(local);
    const now = get(deps.read(user));
    if (newest?.user !== user) newest = null;
    if (!has(now)) return now;
    // If the latest refresh failed (offline / unreachable), NEVER keep serving a stale/empty figure as usable!
    if (now.late) return { missing: 'unread', why: UNREAD_WORDS };
    const serverVal = now.value.value ?? EMPTY_SAFE_MONEY_PREFERENCE;
    if (now.value.version >= (newest?.version ?? 0)) {
      newest = { user, version: now.value.version, value: serverVal, at: now.at };
    }
    maybeMigrate(user, now.value.version, now.value.value);
    // If legacy carry-over failed to save, never fall back to showing an empty server record as usable.
    if (!migratingUsers.has(user) && (migrationFailures.get(user) ?? 0) > 0 && !isMigrated(user)) {
      return { missing: 'unread', why: UNREAD_WORDS };
    }
    return { value: newest!, at: newest!.at };
  }

  function effectivePref(get: Get): Answer<SafeMoneyPreferenceValue> {
    const user = get(deps.userId);
    if (user === null) return { value: EMPTY_SAFE_MONEY_PREFERENCE, at: 0 };
    return map(record(get, user), ({ value }) =>
      unsaved.filter((one) => one.user === user).reduce((acc, { op }) => applySafeMoneyOp(acc, op), value),
    );
  }

  const peek: Get = (one) => one.read();

  async function writeWithRebase(
    user: string,
    op: SafeMoneyOp,
    explicitStart?: { version: number; value: SafeMoneyPreferenceValue },
  ): Promise<boolean> {
    let base = explicitStart;
    if (!base) {
      const cur = record(peek, user);
      if (!has(cur)) {
        lastSaveError = { user, words: UNREAD_WORDS };
        return false;
      }
      base = cur.value;
    }

    for (let attempt = 0; attempt < maxRetries; attempt += 1) {
      if (deps.userId.read() !== user) return false;
      const client = deps.api();
      const next = applySafeMoneyOp(base.value, op);
      if (base.version > 0 && canonicalJson(next) === canonicalJson(base.value)) {
        if (deps.userId.read() === user && base.version >= (newest?.version ?? 0)) {
          newest = { user, version: base.version, value: base.value, at: clock() };
        }
        if (lastSaveError?.user === user) lastSaveError = null;
        return true;
      }
      const clientRequestId = safeMoneyRequestId(user, base.version, next);
      const reply = await callAs(
        client,
        IDENTITY_PREFERENCES_SET,
        { namespace: SAFE_MONEY_NAMESPACE, value: next, ifVersion: base.version, clientRequestId },
        storedSchema,
      );
      if (reply.ok) {
        const storedValue = reply.data.value ?? EMPTY_SAFE_MONEY_PREFERENCE;
        if (deps.userId.read() === user && reply.data.version >= (newest?.version ?? 0)) {
          newest = { user, version: reply.data.version, value: storedValue, at: clock() };
        }
        if (lastSaveError?.user === user) lastSaveError = null;
        try {
          const seat = shared(
            `${user}:${SAFE_MONEY_NAMESPACE}`,
            () => undefined,
            () => undefined,
          );
          seat.tellOtherTabs(reply.data.version);
          seat.leave();
        } catch {
          // cross-tab broadcast is best-effort
        }
        return true;
      }
      if (!reply.message.includes(CONFLICT)) {
        lastSaveError = { user, words: SAVE_FAILED_WORDS };
        deps.again(user);
        return false;
      }
      // Version conflict: read latest from server and rebase our semantic operation on top.
      if (deps.userId.read() !== user) return false;
      const fresh = await readSafeMoney(client);
      if (!fresh.ok) {
        lastSaveError = { user, words: SAVE_FAILED_WORDS };
        deps.again(user);
        return false;
      }
      const freshValue = fresh.data.value ?? EMPTY_SAFE_MONEY_PREFERENCE;
      base = { version: fresh.data.version, value: freshValue };
      if (deps.userId.read() === user && fresh.data.version >= (newest?.version ?? 0)) {
        newest = { user, version: fresh.data.version, value: freshValue, at: clock() };
      }
    }

    lastSaveError = { user, words: SAVE_FAILED_WORDS };
    deps.again(user);
    return false;
  }

  function enqueue(user: string, op: SafeMoneyOp): boolean {
    const cur = record(peek, user);
    if (!has(cur)) {
      lastSaveError = { user, words: UNREAD_WORDS };
      tell();
      return false;
    }
    if (lastSaveError?.user === user) lastSaveError = null;
    const entry = { user, op };
    unsaved = [...unsaved, entry];
    tell();
    const run = queue
      .then(() => writeWithRebase(user, op))
      .catch(() => {
        lastSaveError = { user, words: SAVE_FAILED_WORDS };
        return false;
      })
      .finally(() => {
        unsaved = unsaved.filter((one) => one !== entry);
        tell();
      });
    queue = run;
    return true;
  }

  // Keep cross-tab & focus refresh alive whenever any screen watches setting, bills, silence, or dayOffered.
  let activeWatchers = 0;
  let seat: SharedRecordSeat | null = null;
  let stopUserWatch: (() => void) | null = null;
  let onFocusOrVisible: (() => void) | null = null;

  function attachSync(): () => void {
    activeWatchers += 1;
    if (activeWatchers === 1) {
      const join = () => {
        seat?.leave();
        const user = deps.userId.read();
        seat =
          user === null
            ? null
            : shared(
                `${user}:${SAFE_MONEY_NAMESPACE}`,
                () => deps.again(user),
                () => deps.again(user),
              );
      };
      join();
      stopUserWatch = deps.userId.watch(join);
      onFocusOrVisible = () => {
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
        const user = deps.userId.read();
        if (user !== null) deps.again(user);
      };
      if (typeof window !== 'undefined') window.addEventListener('focus', onFocusOrVisible);
      if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onFocusOrVisible);
    }
    return () => {
      activeWatchers = Math.max(0, activeWatchers - 1);
      if (activeWatchers === 0) {
        stopUserWatch?.();
        stopUserWatch = null;
        seat?.leave();
        seat = null;
        if (onFocusOrVisible) {
          if (typeof window !== 'undefined') window.removeEventListener('focus', onFocusOrVisible);
          if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onFocusOrVisible);
          onFocusOrVisible = null;
        }
      }
    };
  }

  const withSync = <T>(base: Live<T>): Live<T> => ({
    read: base.read,
    watch(onChange) {
      const stopSync = attachSync();
      const stopBase = base.watch(onChange);
      return () => {
        stopBase();
        stopSync();
      };
    },
  });

  /** Strict live view: never downgrades an offline/unread failure to stale `old` data. */
  const strictLive = <T>(work: (get: Get) => Answer<T>): Live<T> =>
    withSync(
      derive<Known<T>>((get) => {
        const now = work(get);
        if (has(now)) return now.late ? { is: 'unknown', why: UNREAD_WORDS } : { is: 'known', value: now.value, at: now.at };
        return now.missing === 'loading' ? { is: 'loading' } : { is: 'unknown', why: now.why };
      }),
    );

  const settingLive = strictLive<SafeMoneySetting>((get) =>
    map(effectivePref(get), (pref): SafeMoneySetting => ({
      target: pref.target,
      updatedAt: pref.targetUpdatedAt,
      ...(pref.pots?.length ? { pots: pref.pots } : {}),
      winHandledAt: pref.winHandledAt,
    })),
  );

  const billsLive = strictLive<readonly Bill[]>((get) => map(effectivePref(get), (pref) => fromPreferenceBills(pref.bills, clock())));

  const silenceLive = strictLive<Silence>((get) => map(effectivePref(get), (pref): Silence => pref.silence));

  const dayOfferedLive = strictLive<boolean>((get) => map(effectivePref(get), (pref) => pref.dayOffered));

  let cachedSaveError: Known<string | null> = { is: 'known', value: null, at: 0 };
  const saveError: Live<string | null> = {
    read(): Known<string | null> {
      const user = deps.userId.read();
      const words = user !== null && lastSaveError?.user === user ? lastSaveError.words : null;
      if (cachedSaveError.is === 'known' && cachedSaveError.value === words) return cachedSaveError;
      cachedSaveError = { is: 'known', value: words, at: 0 };
      return cachedSaveError;
    },
    watch(onChange) {
      const a = local.watch(onChange);
      const b = deps.userId.watch(onChange);
      return () => {
        a();
        b();
      };
    },
  };

  const silence: SafeMoneyStore['silence'] & { set(next: Silence): void } = {
    read: silenceLive.read,
    watch: silenceLive.watch,
    set(next) {
      const user = deps.userId.read();
      if (user === null) return;
      const curAns = effectivePref(peek);
      if (!has(curAns)) return;
      const cur = curAns.value.silence;
      const ignoreIncrements: Record<string, number> = {};
      for (const [k, v] of Object.entries(next.ignored)) {
        const diff = v - (cur.ignored[k] ?? 0);
        if (diff > 0) ignoreIncrements[k] = diff;
      }
      const until: Record<string, number> = {};
      for (const [k, v] of Object.entries(next.until ?? {})) {
        if (v > (cur.until?.[k] ?? 0)) until[k] = v;
      }
      if (Object.keys(ignoreIncrements).length === 0 && Object.keys(until).length === 0) return;
      enqueue(user, { kind: 'silenceDelta', ignoreIncrements, until, now: clock() });
    },
  };

  const dayOffered = {
    read: dayOfferedLive.read,
    watch: dayOfferedLive.watch,
    set(next: boolean) {
      if (!next) return;
      const user = deps.userId.read();
      if (user === null) return;
      enqueue(user, { kind: 'dayOffered' });
    },
  };

  const bills: Live<readonly Bill[]> & { set(next: readonly Bill[]): void } = {
    read: billsLive.read,
    watch: billsLive.watch,
    set(next) {
      const user = deps.userId.read();
      if (user === null) return;
      const curAns = effectivePref(peek);
      if (!has(curAns)) {
        lastSaveError = { user, words: UNREAD_WORDS };
        tell();
        return;
      }
      const now = clock();
      const nextBills = toPreferenceBills(next, now);
      const curById = new Map(curAns.value.bills.map((b) => [b.id, b]));
      const nextIds = new Set(nextBills.map((b) => b.id));
      const removedIds: string[] = [];
      for (const id of curById.keys()) {
        if (!nextIds.has(id)) removedIds.push(id);
      }
      const upserts: SafeMoneyBill[] = [];
      for (const bill of nextBills) {
        const prev = curById.get(bill.id);
        if (!prev || !sameBillFields(prev, bill)) upserts.push(bill);
      }
      if (removedIds.length === 0 && upserts.length === 0) return;
      enqueue(user, { kind: 'billsDiff', upserts, removedIds, now });
    },
  };

  const store: SafeMoneyRemote['store'] = {
    read: settingLive.read,
    watch: settingLive.watch,
    silence,
    dayOffered,
    setTarget(amount, now = clock()) {
      const user = deps.userId.read();
      if (user === null) return false;
      let canonical: Dec | null = null;
      if (amount !== null) {
        const parsed = parseSafeAmount(amount);
        if (parsed === null) return false;
        canonical = formatDec(parsed);
      }
      return enqueue(user, { kind: 'setTarget', target: canonical, at: now });
    },
    addPot(name, amount, now = clock()) {
      const user = deps.userId.read(),
        value = parseSafeAmount(amount),
        called = name.trim(),
        cur = effectivePref(peek);
      if (user === null || !has(cur) || !called || called.length > SAFE_MONEY_POT_NAME_MAX || !value) return false;
      if ((cur.value.pots?.length ?? 0) >= SAFE_MONEY_MAX_POTS) return false;
      return enqueue(user, { kind: 'addPot', pot: { id: `pot:${crypto.randomUUID()}`, name: called, amount: formatDec(value) }, at: now });
    },
    removePot(id, now = clock()) {
      const user = deps.userId.read();
      return user !== null && enqueue(user, { kind: 'removePot', id, at: now });
    },
    markWinHandled(at = clock()) {
      const user = deps.userId.read();
      if (user === null) return;
      enqueue(user, { kind: 'winHandled', at });
    },
    dismiss(line, now = clock()) {
      const user = deps.userId.read();
      if (user === null) return;
      if (urgencyOf(line) === 'forced') return;
      enqueue(user, { kind: 'dismiss', line, now });
    },
  };

  return {
    store,
    bills,
    saveError,
    retry() {
      const user = deps.userId.read();
      if (user !== null) {
        if (lastSaveError?.user === user) lastSaveError = null;
        migrationFailures.delete(user);
        migrationBackoffUntil.delete(user);
        tell();
        deps.again(user);
      }
    },
    async flush() {
      await queue;
    },
  };
}
