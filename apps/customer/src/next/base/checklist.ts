/** What somebody wants to have looked at before a trade: their own lines, and whether an order waits until each of them is ticked. */
import type { Draft, MarketId, Plug, Preview } from '../plug.ts';
import { keptOnce, type Stored } from './kept.ts';

/** Its name, and what else somebody types for it. */
export const CHECKLIST = 'Checklist before a trade',
  CHECKLIST_CALLED = [
    'checklist',
    'my checklist',
    'trade checklist',
    'trading checklist',
    'pre-trade checklist',
    'pre trade checklist',
    'check list',
  ],
  CHECKLIST_ALSO = 'rules plan discipline tick before order';
export const LINES_MOST = 8,
  LINE_LONGEST = 80;
export interface Checklist {
  readonly lines: readonly string[];
  /** The order can't be sent before every line is ticked. Without it the list only reminds. */
  readonly holds: boolean;
}
export const NO_CHECKLIST: Checklist = { lines: [], holds: false };
/** Shown to whoever has none yet. Each is only taken by a press. */
export const STARTERS = ['With the trend', 'Stop loss set', 'Loss is one I accept', 'No big news in the next hour'] as const;

const clean = (line: string): string => line.trim().replace(/\s+/g, ' ').slice(0, LINE_LONGEST);
/** As it comes from the browser or from another device: what isn't a line is left out, and each stands once. */
export function readChecklist(raw: unknown): Checklist {
  if (typeof raw !== 'object' || raw === null) return NO_CHECKLIST;
  const { lines, holds } = raw as { lines?: unknown; holds?: unknown };
  const good = (Array.isArray(lines) ? lines : []).flatMap((one: unknown) => (typeof one === 'string' && clean(one) ? [clean(one)] : []));
  return { lines: [...new Set(good)].slice(0, LINES_MOST), holds: holds === true };
}
/** With one more line. Words: why not. */
export function withLine(now: Checklist, typed: string): Checklist | string {
  const line = clean(typed);
  if (!line) return 'Write what you want to check.';
  if (now.lines.some((one) => one.toLowerCase() === line.toLowerCase())) return 'This line is on your checklist already.';
  if (now.lines.length >= LINES_MOST) return `${LINES_MOST} lines is the most. Remove one first.`;
  return { ...now, lines: [...now.lines, line] };
}
export const withoutLine = (now: Checklist, line: string): Checklist => ({ ...now, lines: now.lines.filter((one) => one !== line) });

/** One for the whole page, whoever asks. Null: nothing is kept here. */
export const checklistOf = (p: Plug): Stored<unknown> | null =>
  p.kept ? keptOnce<unknown>(p, 'checklist', () => p.kept!<unknown>('checklist', NO_CHECKLIST)) : null;
export const checklistNow = (p: Plug): Checklist => {
  const now = checklistOf(p)?.read();
  return now && 'value' in now ? readChecklist(now.value) : NO_CHECKLIST;
};

/** Only an order that adds risk is asked about. Whatever closes, protects or cancels never waits for a list. */
export function addsRisk(d: Draft, v: Pick<Preview, 'effect'> | null, spot: boolean): boolean {
  if (d.do === 'flip') return true;
  if (d.do !== 'open' && d.do !== 'ladder') return false;
  if ((d.do === 'open' && d.closesOnly) || (spot && d.side === 'short')) return false;
  return v?.effect !== 'shrinks' && v?.effect !== 'closes';
}
/** What is ticked in the review that stands open. It is read at the press, and kept with the trade once the exchange took the order. */
export interface Ticks {
  readonly market: MarketId;
  readonly ticked: readonly string[];
  readonly open: readonly string[];
}
const standing = new WeakMap<Plug, Ticks>();
export const ticksNow = (p: Plug): Ticks | null => standing.get(p) ?? null;
/** Gives back how it is taken away again. */
export function ticksStand(p: Plug, ticks: Ticks): () => void {
  standing.set(p, ticks);
  return () => {
    if (standing.get(p) === ticks) standing.delete(p);
  };
}
/** An order that would go without its review opens it instead. */
export const checksFirst = (p: Plug, d: Draft, v: Pick<Preview, 'effect'> | null): boolean => {
  const { lines, holds } = checklistNow(p);
  return holds && lines.length > 0 && p.replayAt === undefined && addsRisk(d, v, false);
};
