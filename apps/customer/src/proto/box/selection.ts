export type Listed = { keys: readonly string[]; groups: readonly string[] };
export type Held = Listed & {
  query: string;
  key: string | null;
  at: number | null;
  targeted?: boolean;
  thing?: string | null;
  closedAt?: number;
};

export const LOST = -2;

export function selectedIndex(now: Listed & { query: string }, at: number | null, first: number, held: Held | null): number {
  const fallback = Math.min(at ?? first, Math.max(0, now.keys.length - 1));
  if (!held || held.key === null || held.query !== now.query || held.at !== at) return fallback;
  const kept = now.keys.indexOf(held.key);
  if (kept < 0 && held.targeted) return LOST;
  if (at !== null) return kept >= 0 ? kept : fallback;
  const top = now.keys[first];
  const topIsNew = top === undefined || !held.keys.includes(top) || !held.groups.includes(now.groups[first]!);
  return topIsNew || kept < 0 ? fallback : kept;
}
