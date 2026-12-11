import { dec } from '../../../data/decimal';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function parseAccountId(raw: string): string | null {
  const id = raw.trim();
  return UUID.test(id) ? id.toLowerCase() : null;
}

export interface Source {
  id: string;
  asset: string;
  name: string | null;
  space: string;
  heldAt: string | null;
  balance: string;
}

const STABLECOINS = ['USDT', 'USDC'];
const assetRank = (asset: string): number => (STABLECOINS.includes(asset) ? 0 : asset === 'USD' ? 1 : 2);

export interface SpaceRow {
  id: string;
  assetId: string;
  kind: 'primary' | 'named';
  name: string;
  lockedUntil: string | null;
  balance: string;
  heldAt?: { label: string } | null;
}

export function sourcesFrom(spaces: readonly SpaceRow[], nowMs: number): Source[] {
  return spaces
    .filter((space) => {
      const balance = dec(space.balance);
      if (balance === null || balance <= 0n) return false;
      if (space.lockedUntil) {
        const until = Date.parse(space.lockedUntil);
        if (!Number.isFinite(until) || until > nowMs) return false;
      }
      return true;
    })
    .sort(
      (a, b) =>
        assetRank(a.assetId) - assetRank(b.assetId) ||
        Number(b.kind === 'primary') - Number(a.kind === 'primary') ||
        a.assetId.localeCompare(b.assetId),
    )
    .map((space) => ({
      id: space.id,
      asset: space.assetId,
      name: space.kind === 'named' ? space.name : null,
      space: space.name,
      heldAt: space.heldAt?.label ?? null,
      balance: space.balance,
    }));
}

export const SAVED_PAGE = 100;

const MISREAD: Record<string, string> = {
  '0': 'o',
  '1': 'l',
  i: 'l',
  '5': 's',
  '2': 'z',
  '8': 'b',
  '3': 'e',
  '4': 'a',
  '6': 'g',
  '9': 'g',
  '7': 't',
};

export function handleSkeleton(handle: string): string {
  return [...handle.toLowerCase().replace(/^@/, '').replace(/_/g, '').replace(/rn/g, 'm').replace(/vv/g, 'w')]
    .map((char) => MISREAD[char] ?? char)
    .join('');
}

function editsWithin(a: string, b: string, cap: number): boolean {
  if (Math.abs(a.length - b.length) > cap) return false;
  const rows: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) rows[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, rows[i - 2]![j - 2]! + 1);
      rows[i]![j] = best;
    }
  }
  return rows[a.length]![b.length]! <= cap;
}

export function lookalikeOf(handle: string, saved: readonly string[]): string | null {
  const typed = handle.replace(/^@/, '').toLowerCase();
  if (saved.some((row) => row.toLowerCase() === typed)) return null;
  const shape = handleSkeleton(typed);
  for (const row of saved) {
    const theirs = row.toLowerCase();
    if (handleSkeleton(theirs) === shape) return row;
    if (typed.length >= 5 && theirs.length >= 5 && editsWithin(typed, theirs, 1)) return row;
  }
  return null;
}

export type AmountCheck = { kind: 'empty' } | { kind: 'zero' } | { kind: 'exceeds' } | { kind: 'ok' };

export function checkAmount(amount: string, source: Pick<Source, 'balance'> | null): AmountCheck {
  if (amount === '' || amount === '.') return { kind: 'empty' };
  const typed = dec(amount);
  if (typed === null) return { kind: 'empty' };
  if (typed <= 0n) return { kind: 'zero' };
  const have = source ? dec(source.balance) : null;
  if (have === null) return { kind: 'empty' };
  return typed > have ? { kind: 'exceeds' } : { kind: 'ok' };
}

export interface MemoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}
const browserStorage = (): MemoryStorage | null => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

const memoryKey = (userId: string) => `intafaced.pay.recipients.v1:${userId}`;
const MEMORY_LIMIT = 50;

function readRecipients(userId: string, storage: MemoryStorage | null): string[] | null {
  try {
    const raw = storage?.getItem(memoryKey(userId));
    if (raw === undefined) return null;
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.every((entry) => typeof entry === 'string') ? (parsed as string[]) : null;
  } catch {
    return null;
  }
}

export function sentBefore(userId: string, recipientId: string, storage: MemoryStorage | null = browserStorage()): boolean {
  return readRecipients(userId, storage)?.includes(recipientId.toLowerCase()) ?? false;
}

export function rememberRecipient(userId: string, recipientId: string, storage: MemoryStorage | null = browserStorage()): void {
  try {
    const id = recipientId.toLowerCase();
    const known = (readRecipients(userId, storage) ?? []).filter((entry) => entry !== id);
    storage?.setItem(memoryKey(userId), JSON.stringify([id, ...known].slice(0, MEMORY_LIMIT)));
  } catch {
  }
}
