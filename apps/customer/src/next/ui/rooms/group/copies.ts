/** What somebody takes over from a group's page into their own things, and what a leader gives away of theirs. A copy is only ever added. */
import { groupPageChangeSchema, type GroupPageChange, type GroupScan, type GroupSession } from '@intafaced/contracts/trade-group-page';
import { alike, nameOf, scansOf, settled, type Scan, type Settled } from '../../desk/parts/scans.ts';

const made = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
/** What of a scan is the same for everybody: what it asks. */
export const scanGiven = ({ name, set }: Pick<Scan, 'name' | 'set'>): GroupScan => {
  const { span, sort, up, which, floor, when, chartLimit } = set;
  return {
    id: `scan-${made()}`,
    name,
    set: { span, sort, up, which, floor, when: when.map((one) => ({ ...one })), ...(chartLimit ? { chartLimit } : {}) },
  };
};
export const setOf = (one: GroupScan): Settled => settled(one.set);
/** The same scan among their own, whatever they call it. */
export const ownScan = (raw: unknown, one: GroupScan): Scan | undefined =>
  scansOf(raw).find((x) => !x.set.unsupported && !x.charts && alike(x.set, setOf(one)));
/** One more in what is kept. `next` null: they have it. What stands there stays as it was written. */
export function scanTaken(raw: unknown, one: GroupScan): { id: string; next: unknown } | { no: string } {
  const all = raw === null || raw === undefined ? [] : raw,
    set = setOf(one),
    has = ownScan(all, one);
  if (set.unsupported) return { no: 'This version of the app can’t open this scan.' };
  if (!Array.isArray(all)) return { no: 'Your scans can’t be read right now.' };
  if (has) return { id: has.id, next: null };
  const taken = new Set(scansOf(all).map((x) => x.name.toLowerCase())),
    base = nameOf(one.name).slice(0, 36);
  let name = base;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
  const id = `scan-${made()}`;
  return { id, next: [...(all as unknown[]), { id, name, set }] };
}

/** An address as somebody types or pastes it, as it will be opened. Null: no browser opens it over a safe connection. */
export function linkOf(typed: string): string | null {
  const text = typed.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
    return url.protocol === 'https:' && !url.username && !url.password && url.hostname.includes('.') ? url.href : null;
  } catch {
    return null;
  }
}
/** A session from what stands in the form, or why it can't be one yet. `at`: what the browser's own field gives, in the time of this device. */
export function sessionOf(typed: { title: string; at: string; link: string }): GroupSession | { no: string } {
  const title = typed.title.replace(/\s+/g, ' ').trim(),
    link = linkOf(typed.link),
    at = typed.at ? new Date(typed.at) : null;
  if (!title) return { no: 'Give it a title.' };
  if (!link) return { no: 'Add a link that starts with https.' };
  if (at && Number.isNaN(at.getTime())) return { no: 'Pick a day and a time, or leave both empty.' };
  const one = { id: `session-${made()}`, title, at: at?.toISOString() ?? null, link };
  return fits({ sessions: [one] }) ? one : { no: 'Use a shorter title and a plain link.' };
}
export const fits = (change: GroupPageChange): boolean => groupPageChangeSchema.safeParse(change).success;

/** Started so long ago, a session can still be joined: nobody says how long it takes. */
const STILL_MS = 2 * 3_600_000;
export interface Listed {
  /** Still to come or just begun, the next one first. */
  readonly next: readonly (GroupSession & { at: string })[];
  /** To open at any time. */
  readonly lessons: readonly GroupSession[];
  /** Over, the last one first. */
  readonly past: readonly (GroupSession & { at: string })[];
}
export function listed(all: readonly GroupSession[], now: number): Listed {
  const timed = all
      .filter((one): one is GroupSession & { at: string } => one.at !== null)
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
    over = (one: { at: string }): boolean => Date.parse(one.at) + STILL_MS < now;
  return { next: timed.filter((one) => !over(one)), lessons: all.filter((one) => one.at === null), past: timed.filter(over).reverse() };
}
