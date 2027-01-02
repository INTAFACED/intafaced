import { z } from 'zod';

export const SAFE_MONEY_NAMESPACE = 'money.safe' as const;

export const SAFE_MONEY_MAX_BILLS = 50;
export const SAFE_MONEY_BILL_ID_MAX = 80;
export const SAFE_MONEY_BILL_NAME_MAX = 60;
export const SAFE_MONEY_MAX_POTS = 20;
export const SAFE_MONEY_POT_NAME_MAX = 40;
export const SAFE_MONEY_MAX_SILENCE_KEYS = 200;
export const SAFE_MONEY_SILENCE_KEY_MAX = 120;
export const SAFE_MONEY_MAX_REMOVED_BILLS = 100;
export const SAFE_MONEY_BILL_WINDOW_DAYS = 45;

const MAX_EPOCH_MS = 8_640_000_000_000_000;
const DAY_MS = 86_400_000;
const TOMBSTONE_RETENTION_MS = 60 * DAY_MS;

const NON_NEG_DEC_RE = /^(?:0|[1-9]\d{0,17})(?:\.\d{1,18})?$/;
const ANY_NON_NEG_DEC_RE = /^(?:0|[1-9]\d*)(?:\.\d+)?$/;
const POS_DEC_RE = /^(?:[1-9]\d{0,17}(?:\.\d{1,18})?|0\.0*[1-9]\d*)$/;

/** Exact non-negative canonical decimal string (up to 18 integer and 18 fractional digits, never a JS number). */
export const safeMoneyNonNegDecSchema = z.string().regex(NON_NEG_DEC_RE, 'non-negative exact decimal');

/** Exact strictly positive canonical decimal string (up to 18 fractional digits, never zero or negative). */
export const safeMoneyPosDecSchema = z
  .string()
  .regex(NON_NEG_DEC_RE, 'non-negative exact decimal')
  .regex(POS_DEC_RE, 'positive exact decimal');

const epochMs = z.number().int().min(0).max(MAX_EPOCH_MS);

export const safeMoneyBillSchema = z
  .object({
    id: z.string().min(1).max(SAFE_MONEY_BILL_ID_MAX),
    name: z.string().min(1).max(SAFE_MONEY_BILL_NAME_MAX),
    amount: safeMoneyPosDecSchema,
    dueAt: epochMs,
    locked: z.boolean().optional(),
    updatedAt: epochMs.optional(),
  })
  .strict();
export type SafeMoneyBill = z.infer<typeof safeMoneyBillSchema>;

/** A name for a part of the figure. It moves nothing and holds nothing: what is safe is the figure, and the pots never add up to more than it. */
export const safeMoneyPotSchema = z
  .object({
    id: z.string().min(1).max(SAFE_MONEY_BILL_ID_MAX),
    name: z.string().min(1).max(SAFE_MONEY_POT_NAME_MAX),
    amount: safeMoneyPosDecSchema,
  })
  .strict();
export type SafeMoneyPot = z.infer<typeof safeMoneyPotSchema>;

export const safeMoneySilenceSchema = z
  .object({
    ignored: z
      .record(z.string().min(1).max(SAFE_MONEY_SILENCE_KEY_MAX), z.number().int().min(0).max(1_000_000))
      .refine((map) => Object.keys(map).length <= SAFE_MONEY_MAX_SILENCE_KEYS, 'at most 200 silence keys'),
    until: z
      .record(z.string().min(1).max(SAFE_MONEY_SILENCE_KEY_MAX), epochMs)
      .refine((map) => Object.keys(map).length <= SAFE_MONEY_MAX_SILENCE_KEYS, 'at most 200 dismissal windows')
      .optional(),
  })
  .strict();
export type SafeMoneySilence = z.infer<typeof safeMoneySilenceSchema>;

export const safeMoneyPreferenceValueSchema = z
  .object({
    target: safeMoneyNonNegDecSchema.nullable(),
    targetUpdatedAt: epochMs.nullable(),
    /** They belong to the figure and carry its time: whoever's figure is the newer one, theirs are the pots. */
    pots: z
      .array(safeMoneyPotSchema)
      .max(SAFE_MONEY_MAX_POTS)
      .refine((list) => new Set(list.map((p) => p.id)).size === list.length, 'each pot id once')
      .optional(),
    winHandledAt: epochMs.nullable(),
    bills: z
      .array(safeMoneyBillSchema)
      .max(SAFE_MONEY_MAX_BILLS)
      .refine((list) => new Set(list.map((b) => b.id)).size === list.length, 'each bill id once'),
    removedBills: z
      .record(z.string().min(1).max(SAFE_MONEY_BILL_ID_MAX), epochMs)
      .refine((map) => Object.keys(map).length <= SAFE_MONEY_MAX_REMOVED_BILLS, 'at most 100 removed bill tombstones')
      .optional(),
    silence: safeMoneySilenceSchema,
    dayOffered: z.boolean(),
  })
  .strict();
export type SafeMoneyPreferenceValue = z.infer<typeof safeMoneyPreferenceValueSchema>;

export const safeMoneyPreferenceSchema = z
  .object({
    namespace: z.literal(SAFE_MONEY_NAMESPACE),
    version: z.number().int(),
    value: safeMoneyPreferenceValueSchema.nullable(),
  })
  .strict();
export type SafeMoneyPreference = z.infer<typeof safeMoneyPreferenceSchema>;

export const EMPTY_SAFE_MONEY_PREFERENCE: SafeMoneyPreferenceValue = {
  target: null,
  targetUpdatedAt: null,
  winHandledAt: null,
  bills: [],
  silence: { ignored: {} },
  dayOffered: false,
};

function splitDec(raw: string | null | undefined): readonly [string, string] | null {
  if (typeof raw !== 'string' || !ANY_NON_NEG_DEC_RE.test(raw)) return null;
  const dot = raw.indexOf('.');
  return dot === -1 ? [raw, ''] : [raw.slice(0, dot), raw.slice(dot + 1).replace(/0+$/, '')];
}

function compareExactDec(a: string, b: string): number {
  const sa = splitDec(a);
  const sb = splitDec(b);
  if (!sa || !sb) return 0;
  const wa = BigInt(sa[0]);
  const wb = BigInt(sb[0]);
  if (wa !== wb) return wa > wb ? 1 : -1;
  const maxFrac = Math.max(sa[1].length, sb[1].length);
  for (let i = 0; i < maxFrac; i += 1) {
    const ca = i < sa[1].length ? sa[1].charCodeAt(i) : 48;
    const cb = i < sb[1].length ? sb[1].charCodeAt(i) : 48;
    if (ca !== cb) return ca > cb ? 1 : -1;
  }
  return 0;
}

function addExactDec(a: string, b: string): string {
  const sa = splitDec(a);
  const sb = splitDec(b);
  if (!sa || !sb) return '0';
  const places = Math.max(sa[1].length, sb[1].length);
  const zeros = (n: number) => '0'.repeat(n);
  const ia = BigInt(sa[0] + sa[1] + zeros(places - sa[1].length));
  const ib = BigInt(sb[0] + sb[1] + zeros(places - sb[1].length));
  const sum = (ia + ib).toString();
  if (places === 0) return sum;
  const padded = sum.length <= places ? `${zeros(places - sum.length + 1)}${sum}` : sum;
  const cut = padded.length - places;
  const whole = padded.slice(0, cut);
  const frac = padded.slice(cut).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

/**
 * Exact unified safe-money target for a person at `now` (UTC ms):
 * `max(explicitTarget, sum(active unlocked bills due within 45 days) + pots)`, or `null` when unset.
 * Never invents zero or uses floating-point arithmetic.
 */
export function effectiveSafeMoneyTarget(
  value: Pick<SafeMoneyPreferenceValue, 'target' | 'bills' | 'pots'> | null | undefined,
  now: number = Date.now(),
): string | null {
  if (!value) return null;
  if (value.target !== null && !NON_NEG_DEC_RE.test(value.target)) return null;
  const explicitParts = value.target === null ? null : splitDec(value.target);
  const explicit = explicitParts ? (explicitParts[1] ? `${explicitParts[0]}.${explicitParts[1]}` : explicitParts[0]) : null;

  let billsSum = '0';
  let hasActiveBill = false;
  for (const bill of value.bills) {
    if (bill.locked) continue;
    const dueDays = Math.ceil((bill.dueAt - now) / DAY_MS);
    if (!Number.isFinite(dueDays) || dueDays > SAFE_MONEY_BILL_WINDOW_DAYS) continue;
    if (!NON_NEG_DEC_RE.test(bill.amount) || compareExactDec(bill.amount, '0') <= 0) return null;
    billsSum = addExactDec(billsSum, bill.amount);
    hasActiveBill = true;
  }

  if (explicit === null && !hasActiveBill) return null;
  if (explicit === null) return billsSum;
  const needed = addExactDec(billsSum, potsTotal(value.pots));
  return compareExactDec(explicit, needed) >= 0 ? explicit : needed;
}

function capRecord<T>(record: Readonly<Record<string, T>>, max: number, rank: (v: T) => number): Record<string, T> {
  const entries = Object.entries(record);
  if (entries.length <= max) return Object.fromEntries(entries);
  entries.sort((a, b) => rank(b[1]) - rank(a[1]) || a[0].localeCompare(b[0]));
  return Object.fromEntries(entries.slice(0, max));
}

function mergeSilence(a: SafeMoneySilence, b: SafeMoneySilence, now: number): SafeMoneySilence {
  const ignoredRaw: Record<string, number> = {};
  for (const [k, v] of Object.entries(a.ignored)) {
    if (v > 0) ignoredRaw[k] = v;
  }
  for (const [k, v] of Object.entries(b.ignored)) {
    if (v > 0) ignoredRaw[k] = Math.max(ignoredRaw[k] ?? 0, v);
  }
  const ignored = capRecord(ignoredRaw, SAFE_MONEY_MAX_SILENCE_KEYS, (n) => n);

  const untilRaw: Record<string, number> = {};
  for (const [k, v] of Object.entries(a.until ?? {})) {
    if (v > now) untilRaw[k] = v;
  }
  for (const [k, v] of Object.entries(b.until ?? {})) {
    if (v > now) untilRaw[k] = Math.max(untilRaw[k] ?? 0, v);
  }
  const until = capRecord(untilRaw, SAFE_MONEY_MAX_SILENCE_KEYS, (ts) => ts);
  return Object.keys(until).length > 0 ? { ignored, until } : { ignored };
}

type Figure = Pick<SafeMoneyPreferenceValue, 'target' | 'targetUpdatedAt' | 'pots'>;

/** What the pots add up to. */
export const potsTotal = (pots: readonly SafeMoneyPot[] | undefined): string =>
  (pots ?? []).reduce((sum, { amount }) => addExactDec(sum, amount), '0');

/** The figure with these pots in it. It grows where they need more, and never gets smaller by them. */
export function withPots(target: string | null, pots: readonly SafeMoneyPot[]): Pick<SafeMoneyPreferenceValue, 'target' | 'pots'> {
  const total = potsTotal(pots);
  if (!pots.length) return { target };
  return { target: target === null || compareExactDec(total, target) > 0 ? total : target, pots: [...pots] };
}

/** The same figure set again keeps its pots. One that is too small for them has none: a name for money that isn't kept apart would be untrue. */
export function withTarget(
  target: string | null,
  pots: readonly SafeMoneyPot[] | undefined,
): Pick<SafeMoneyPreferenceValue, 'target' | 'pots'> {
  return pots?.length && target !== null && compareExactDec(potsTotal(pots), target) <= 0 ? { target, pots: [...pots] } : { target };
}

function pickNewerTarget(a: Figure, b: Figure): Figure {
  const newer = newerTarget(a, b);
  // The same figure at the same moment: the one with more names, and then whichever reads first, so that both orders give one answer.
  const [pots] = [a, b]
    .flatMap((one) => (one.pots?.length && one.target === newer.target && one.targetUpdatedAt === newer.targetUpdatedAt ? [one.pots] : []))
    .sort((x, y) => y.length - x.length || canonicalJson(x).localeCompare(canonicalJson(y)));
  return pots ? { ...newer, pots } : newer;
}
function newerTarget(a: Figure, b: Figure): Figure {
  const { target: aTarget, targetUpdatedAt: aAt } = a;
  const { target: bTarget, targetUpdatedAt: bAt } = b;
  if (aAt === null && bAt === null) {
    if (aTarget !== null && bTarget === null) return { target: aTarget, targetUpdatedAt: null };
    if (bTarget !== null && aTarget === null) return { target: bTarget, targetUpdatedAt: null };
    if (aTarget === null || bTarget === null) return { target: null, targetUpdatedAt: null };
    return { target: compareExactDec(aTarget, bTarget) >= 0 ? aTarget : bTarget, targetUpdatedAt: null };
  }
  if (aAt === null) return { target: bTarget, targetUpdatedAt: bAt };
  if (bAt === null) return { target: aTarget, targetUpdatedAt: aAt };
  if (aAt > bAt) return { target: aTarget, targetUpdatedAt: aAt };
  if (bAt > aAt) return { target: bTarget, targetUpdatedAt: bAt };
  // Exact same millisecond tie-breaker: commutative & total, preferring protection (non-null, then larger exact amount).
  if (aTarget !== null && bTarget === null) return { target: aTarget, targetUpdatedAt: aAt };
  if (bTarget !== null && aTarget === null) return { target: bTarget, targetUpdatedAt: bAt };
  if (aTarget === null || bTarget === null) return { target: null, targetUpdatedAt: aAt };
  return { target: compareExactDec(aTarget, bTarget) >= 0 ? aTarget : bTarget, targetUpdatedAt: aAt };
}

function pickNewerBill(a: SafeMoneyBill, b: SafeMoneyBill): SafeMoneyBill {
  const aAt = a.updatedAt ?? 0;
  const bAt = b.updatedAt ?? 0;
  if (aAt > bAt) return a;
  if (bAt > aAt) return b;
  const cmpAmt = compareExactDec(a.amount, b.amount);
  if (cmpAmt !== 0) return cmpAmt > 0 ? a : b;
  if (a.dueAt !== b.dueAt) return a.dueAt < b.dueAt ? a : b;
  return a.name.localeCompare(b.name) <= 0 ? a : b;
}

/**
 * Commutative, idempotent merge of two safe-money preference states (server + browser/device).
 * Never lets an empty or older local record overwrite a newer server value, and preserves
 * independent changes to target, bills, tombstones, winHandledAt, silence, and dayOffered.
 */
export function mergeSafeMoneyPreferences(
  server: SafeMoneyPreferenceValue | null,
  local: SafeMoneyPreferenceValue,
  now: number = Date.now(),
): SafeMoneyPreferenceValue {
  const base = server ?? EMPTY_SAFE_MONEY_PREFERENCE;
  const figure = pickNewerTarget(base, local);

  const winHandledAt =
    base.winHandledAt === null
      ? local.winHandledAt
      : local.winHandledAt === null
        ? base.winHandledAt
        : Math.max(base.winHandledAt, local.winHandledAt);

  // Merge tombstones (pruning ancient entries beyond 60 days).
  const minTombstone = Math.max(0, now - TOMBSTONE_RETENTION_MS);
  const removedRaw: Record<string, number> = {};
  for (const [id, ts] of Object.entries(base.removedBills ?? {})) {
    if (ts >= minTombstone) removedRaw[id] = ts;
  }
  for (const [id, ts] of Object.entries(local.removedBills ?? {})) {
    if (ts >= minTombstone) removedRaw[id] = Math.max(removedRaw[id] ?? 0, ts);
  }
  const removedBills = capRecord(removedRaw, SAFE_MONEY_MAX_REMOVED_BILLS, (ts) => ts);

  // Merge bills by id; a tombstone strictly >= bill.updatedAt keeps the bill deleted.
  const byId = new Map<string, SafeMoneyBill>();
  for (const bill of base.bills) {
    byId.set(bill.id, bill);
  }
  for (const bill of local.bills) {
    const existing = byId.get(bill.id);
    byId.set(bill.id, existing ? pickNewerBill(existing, bill) : bill);
  }
  const liveBills: SafeMoneyBill[] = [];
  for (const bill of byId.values()) {
    const removedAt = removedBills[bill.id];
    if (removedAt !== undefined && removedAt >= (bill.updatedAt ?? 0)) continue;
    liveBills.push(bill);
  }
  liveBills.sort((a, b) => a.dueAt - b.dueAt || a.id.localeCompare(b.id));
  const bills = liveBills.slice(0, SAFE_MONEY_MAX_BILLS);

  const silence = mergeSilence(base.silence, local.silence, now);
  const dayOffered = base.dayOffered || local.dayOffered;

  return {
    ...figure,
    winHandledAt,
    bills,
    ...(Object.keys(removedBills).length > 0 ? { removedBills } : {}),
    silence,
    dayOffered,
  };
}

/** Deterministic business idempotency key for `identity.preferences.set` (never random). */
export function safeMoneyRequestId(userId: string, ifVersion: number, value: SafeMoneyPreferenceValue): string {
  return `${SAFE_MONEY_NAMESPACE}:${userId.toLowerCase()}:${ifVersion}:${fnv1a64(canonicalJson(value))}`;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(',')}]`;
  const entries = Object.entries(value)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

function fnv1a64(text: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= BigInt(text.charCodeAt(index));
    hash = (hash * 0x100000001b3n) & 0xffffffffffffffffn;
  }
  return hash.toString(16).padStart(16, '0');
}
