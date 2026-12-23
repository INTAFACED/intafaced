import { useCallback, useSyncExternalStore } from 'react';
import { pacedPaint } from './paint-pace';
import type { Decimal } from './types';

export type VenueMarks = Readonly<Record<string, Decimal>>;

const LISTS_EVERY_MS = 5_000;
const SILENT_AFTER_MS = 20_000;

let streaming = false;
let newest = new Map<string, Decimal>();
let drawn: ReadonlyMap<string, Decimal> = new Map();
let dirty = false;
let listsDirty = false;
let forLists: VenueMarks | null = null;
let listsAt = -Infinity;
let listTimer: ReturnType<typeof setTimeout> | undefined;
let heardAt: number | null = null;
let readFails = false;
let oldSince: number | null = null;
let silence: ReturnType<typeof setTimeout> | undefined;

const cells = new Map<string, Set<() => void>>();
const lists = new Set<() => void>();
const ages = new Set<() => void>();
const tellAll = (watchers: Iterable<() => void>) => Array.from(watchers).forEach((heard) => heard());
const watcherOf = (watchers: Set<() => void>) => (heard: () => void) => {
  watchers.add(heard);
  return () => void watchers.delete(heard);
};

function draw() {
  if (dirty) {
    dirty = false;
    const was = drawn;
    drawn = new Map(newest);
    for (const [symbol, watchers] of cells) if (was.get(symbol) !== drawn.get(symbol)) tellAll(watchers);
  }
  if (listsDirty) {
    const left = LISTS_EVERY_MS - (performance.now() - listsAt);
    if (left <= 0) drawLists();
    else if (listTimer === undefined) {
      listTimer = setTimeout(() => {
        listTimer = undefined;
        if (listsDirty) drawLists();
      }, left);
    }
  }
}
const paint = pacedPaint(draw);

const sameMarks = (a: VenueMarks | null, b: ReadonlyMap<string, Decimal>) =>
  Object.keys(a ?? {}).length === b.size && Array.from(b).every(([symbol, mark]) => a?.[symbol] === mark);

function drawLists() {
  clearTimeout(listTimer);
  listTimer = undefined;
  listsDirty = false;
  listsAt = performance.now();
  if (sameMarks(forLists, newest)) return;
  forLists = newest.size > 0 ? Object.fromEntries(newest) : null;
  tellAll(lists);
}

function setAge(live: boolean) {
  const since = !live && readFails ? heardAt : null;
  if (streaming === live && oldSince === since) return;
  streaming = live;
  oldSince = since;
  tellAll(ages);
}

export function tellStreamedMarks(update: {
  readonly whole: boolean;
  readonly marks: ReadonlyMap<string, Decimal>;
  readonly at: number;
}): void {
  const wasStreaming = streaming;
  if (!wasStreaming) listsAt = -Infinity;
  let changed = false;
  if (update.whole) {
    if (update.marks.size !== newest.size) changed = true;
    else {
      for (const [symbol, mark] of update.marks) {
        if (newest.get(symbol) !== mark) {
          changed = true;
          break;
        }
      }
    }
    if (changed) newest = new Map(update.marks);
  } else {
    for (const [symbol, mark] of update.marks) {
      if (newest.get(symbol) !== mark) {
        newest.set(symbol, mark);
        changed = true;
      }
    }
  }
  heardAt = update.at;
  clearTimeout(silence);
  silence = setTimeout(streamedMarksDown, SILENT_AFTER_MS);
  setAge(true);
  if (changed) {
    dirty = true;
    listsDirty = true;
  }
  if (changed || !wasStreaming) paint.ask();
}

export const streamedMarksDown = (): void => setAge(false);

export function tellVenueMarks(marks: VenueMarks | null): void {
  const read = new Map(Object.entries(marks ?? {}));
  readFails = false;
  if (marks === null) {
    paint.drop();
    clearTimeout(silence);
    clearTimeout(listTimer);
    listTimer = undefined;
    listsDirty = false;
    heardAt = null;
    setAge(false);
  } else {
    if (!streaming) heardAt = Date.now();
    setAge(streaming);
  }
  newest = streaming ? new Map([...read, ...newest]) : read;
  dirty = true;
  draw();
  drawLists();
}

export const venueMarksUnread = (): void => {
  readFails = true;
  setAge(streaming);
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
const watchNothing = () => () => undefined;
const readLists = () => forLists;
export const useVenueMarks = (): VenueMarks | null => useSyncExternalStore(watchLists, readLists, nothing);
export const useVenueMarksIf = (active: boolean): VenueMarks | null =>
  useSyncExternalStore(active ? watchLists : watchNothing, active ? readLists : nothing, nothing);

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
