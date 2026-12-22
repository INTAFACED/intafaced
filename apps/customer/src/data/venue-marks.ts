import { useCallback, useSyncExternalStore } from 'react';
import { pacedPaint } from './paint-pace';
import type { Decimal } from './types';

export type VenueMarks = Readonly<Record<string, Decimal>>;

const LISTS_EVERY_MS = 5_000;
const OLD_AFTER_MS = 20_000;

let streaming = false;
let newest = new Map<string, Decimal>();
let drawn: ReadonlyMap<string, Decimal> = new Map();
let forLists: VenueMarks | null = null;
let listsAt = -Infinity;
let heardAt: number | null = null;
let oldSince: number | null = null;
let growsOld: ReturnType<typeof setTimeout> | undefined;

const cells = new Map<string, Set<() => void>>();
const lists = new Set<() => void>();
const ages = new Set<() => void>();
const tellAll = (watchers: Iterable<() => void>) => Array.from(watchers).forEach((heard) => heard());
const watcherOf = (watchers: Set<() => void>) => (heard: () => void) => {
  watchers.add(heard);
  return () => void watchers.delete(heard);
};

function draw() {
  const was = drawn;
  drawn = new Map(newest);
  for (const [symbol, watchers] of cells) if (was.get(symbol) !== drawn.get(symbol)) tellAll(watchers);
  if (performance.now() - listsAt >= LISTS_EVERY_MS) drawLists();
}
const paint = pacedPaint(draw);

const sameMarks = (a: VenueMarks | null, b: ReadonlyMap<string, Decimal>) =>
  Object.keys(a ?? {}).length === b.size && Array.from(b).every(([symbol, mark]) => a?.[symbol] === mark);

function drawLists() {
  listsAt = performance.now();
  if (sameMarks(forLists, newest)) return;
  forLists = newest.size > 0 ? Object.fromEntries(newest) : null;
  tellAll(lists);
}

function setAge(next: { streaming: boolean; oldSince: number | null }) {
  if (streaming === next.streaming && oldSince === next.oldSince) return;
  ({ streaming, oldSince } = next);
  tellAll(ages);
}
function heardNow(at: number, fromStream: boolean) {
  heardAt = at;
  clearTimeout(growsOld);
  growsOld = setTimeout(() => setAge({ streaming: false, oldSince: heardAt }), OLD_AFTER_MS);
  setAge({ streaming: fromStream, oldSince: null });
}

export function tellStreamedMarks(update: {
  readonly whole: boolean;
  readonly marks: ReadonlyMap<string, Decimal>;
  readonly at: number;
}): void {
  if (!streaming) listsAt = -Infinity;
  if (update.whole) newest = new Map(update.marks);
  else for (const [symbol, mark] of update.marks) newest.set(symbol, mark);
  heardNow(update.at, true);
  paint.ask();
}

export const streamedMarksDown = (): void => setAge({ streaming: false, oldSince });

export function tellVenueMarks(marks: VenueMarks | null): void {
  const read = new Map(Object.entries(marks ?? {}));
  if (marks === null) {
    paint.drop();
    clearTimeout(growsOld);
    newest = read;
    heardAt = null;
    setAge({ streaming: false, oldSince: null });
  } else {
    newest = streaming ? new Map([...read, ...newest]) : read;
    if (!streaming) heardNow(Date.now(), false);
  }
  draw();
  drawLists();
}

export const venueMarksUnread = (): void => {
  if (!streaming) setAge({ streaming, oldSince: heardAt });
};

const nothing = () => null;

function watchMark(symbol: string, heard: () => void): () => void {
  const watchers = cells.get(symbol) ?? new Set();
  cells.set(symbol, watchers.add(heard));
  return () => {
    watchers.delete(heard);
    if (watchers.size === 0 && cells.get(symbol) === watchers) cells.delete(symbol);
  };
}

export function useVenueMark(symbol: string | null, read: Decimal | null = null): Decimal | null {
  const watch = useCallback((heard: () => void) => (symbol === null ? () => undefined : watchMark(symbol, heard)), [symbol]);
  const mark = useSyncExternalStore(watch, () => (symbol === null ? null : (drawn.get(symbol) ?? null)), nothing);
  return mark ?? read;
}

const watchLists = watcherOf(lists);
export const useVenueMarks = (): VenueMarks | null => useSyncExternalStore(watchLists, () => forLists, nothing);

const watchAge = watcherOf(ages);
export function useStreamedMarks(symbols: readonly string[]): readonly (Decimal | null)[] {
  const asked = symbols.join(' ');
  const watch = useCallback(
    (heard: () => void) => {
      const stops = [watchAge(heard), ...asked.split(' ').map((symbol) => watchMark(symbol, heard))];
      return () => stops.forEach((stop) => stop());
    },
    [asked],
  );
  const said = useSyncExternalStore(
    watch,
    () => (streaming ? asked.split(' ').map((symbol) => drawn.get(symbol) ?? '') : []).join(' '),
    () => '',
  );
  const marks = said.split(' ');
  return symbols.map((_, i) => marks[i] || null);
}
export const useMarksOldSince = (): number | null => useSyncExternalStore(watchAge, () => oldSince, nothing);
export const useMarksStreaming = (): boolean =>
  useSyncExternalStore(
    watchAge,
    () => streaming,
    () => false,
  );
export const marksHeardAt = (): number | null => heardAt;
