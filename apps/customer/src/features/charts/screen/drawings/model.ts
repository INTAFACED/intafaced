import { dec, roundToTick, add, type Decimal } from './decimal';
import { collinear, EXTENSION_LEVELS, FIB_LEVELS, type Pt, type Refusal } from './geometry';

export type DrawingKind =
  | 'horizontal'
  | 'ray'
  | 'vertical'
  | 'cross'
  | 'trend'
  | 'info'
  | 'anchoredVwap'
  | 'text'
  | 'fib'
  | 'fibExtension'
  | 'channel'
  | 'pitchfork'
  | 'gannFan'
  | 'gannBox'
  | 'pattern'
  | 'long'
  | 'short'
  | 'measure'
  | 'rectangle'
  | 'ellipse'
  | 'brush';

export type PatternVariant = 'abcd' | 'xabcd';
export type Tone = 'accent' | 'up' | 'down' | 'text';
export const TONES: readonly Tone[] = ['accent', 'up', 'down', 'text'];

export interface Drawing {
  id: string;
  kind: DrawingKind;
  points: Pt[];
  variant?: PatternVariant;
  text?: string;
  size?: number;
  tone: Tone;
  pane?: number;
  levels?: Decimal[];
  locked: boolean;
  hidden: boolean;
  groupId?: string;
}

export interface Group {
  id: string;
  name: string;
  hidden: boolean;
}

export interface DrawingDoc {
  version: 1;
  drawings: Drawing[];
  groups: Group[];
  hiddenAll: boolean;
}

export const EMPTY_DOC: DrawingDoc = { version: 1, drawings: [], groups: [], hiddenAll: false };

export function pointsNeeded(kind: DrawingKind, variant?: PatternVariant): number {
  switch (kind) {
    case 'horizontal':
    case 'vertical':
    case 'cross':
    case 'anchoredVwap':
    case 'text':
      return 1;
    case 'fibExtension':
    case 'channel':
    case 'pitchfork':
    case 'long':
    case 'short':
      return 3;
    case 'pattern':
      return variant === 'xabcd' ? 5 : 4;
    case 'brush':
      return 2;
    default:
      return 2;
  }
}

export const SIZE_DEFAULT = 14;
export const TEXT_SIZES: readonly number[] = [12, 14, 18, 24];

const PANE_KINDS: readonly DrawingKind[] = ['horizontal', 'ray', 'vertical', 'cross', 'trend', 'info', 'text'];
export const allowedOnPane = (kind: DrawingKind, pane: number): boolean => pane === 0 || PANE_KINDS.includes(kind);

function toneFor(kind: DrawingKind): Tone {
  if (kind === 'long') return 'up';
  if (kind === 'short') return 'down';
  if (kind === 'text') return 'text';
  return 'accent';
}

export function makeDrawing(
  id: string,
  kind: DrawingKind,
  points: Pt[],
  extras: { variant?: PatternVariant; text?: string; size?: number; tone?: Tone; pane?: number } = {},
): Drawing {
  const size = extras.size !== undefined && TEXT_SIZES.includes(extras.size) ? extras.size : SIZE_DEFAULT;
  const tone = kind === 'text' && extras.tone && TONES.includes(extras.tone) ? extras.tone : toneFor(kind);
  return {
    id,
    kind,
    points,
    ...(extras.variant ? { variant: extras.variant } : {}),
    ...(kind === 'text' ? { text: extras.text?.trim() || 'Text', size } : {}),
    ...(kind === 'fib' ? { levels: [...FIB_LEVELS] } : {}),
    ...(kind === 'fibExtension' ? { levels: [...EXTENSION_LEVELS] } : {}),
    ...(extras.pane ? { pane: extras.pane } : {}),
    tone,
    locked: false,
    hidden: false,
  };
}

const KIND_KEYS: readonly DrawingKind[] = [
  'horizontal',
  'ray',
  'vertical',
  'cross',
  'trend',
  'info',
  'anchoredVwap',
  'text',
  'fib',
  'fibExtension',
  'channel',
  'pitchfork',
  'gannFan',
  'gannBox',
  'pattern',
  'long',
  'short',
  'measure',
  'rectangle',
  'ellipse',
  'brush',
];

export type CapWhy = 'unset' | 'loading' | 'unavailable';

export interface DrawingLimits {
  drawingCap: number | null;
  brushPointCap: number | null;
  drawingWhy?: CapWhy;
  brushWhy?: CapWhy;
}

export type ModelRefusal =
  | Refusal
  | 'cap-unset'
  | 'cap-loading'
  | 'cap-unavailable'
  | 'cap-reached'
  | 'locked'
  | 'not-found'
  | 'brush-cap-unset'
  | 'brush-cap-loading'
  | 'brush-cap-unavailable'
  | 'outside-bars'
  | 'pane-not-allowed'
  | 'bad-size';

const DRAWING_CAP_REFUSAL: Record<CapWhy, ModelRefusal> = {
  unset: 'cap-unset',
  loading: 'cap-loading',
  unavailable: 'cap-unavailable',
};
const BRUSH_CAP_REFUSAL: Record<CapWhy, ModelRefusal> = {
  unset: 'brush-cap-unset',
  loading: 'brush-cap-loading',
  unavailable: 'brush-cap-unavailable',
};

export const blankCapRefusal = (why: CapWhy | undefined, brush: boolean): ModelRefusal =>
  (brush ? BRUSH_CAP_REFUSAL : DRAWING_CAP_REFUSAL)[why ?? 'unset'];
export type Result = { doc: DrawingDoc } | { refused: ModelRefusal };

export const isRefused = (r: Result): r is { refused: ModelRefusal } => 'refused' in r;

function degenerate(kind: DrawingKind, points: readonly Pt[]): boolean {
  for (let i = 1; i < points.length; i += 1) {
    if (points[i]!.time === points[i - 1]!.time && points[i]!.price === points[i - 1]!.price) return true;
  }
  if (kind === 'pitchfork' && points.length >= 3 && collinear(points[0]!, points[1]!, points[2]!)) return true;
  return false;
}

export function addDrawing(doc: DrawingDoc, drawing: Drawing, limits: DrawingLimits): Result {
  if (limits.drawingCap === null) return { refused: blankCapRefusal(limits.drawingWhy, false) };
  if (doc.drawings.length >= limits.drawingCap) return { refused: 'cap-reached' };
  if (degenerate(drawing.kind, drawing.points)) return { refused: drawing.kind === 'pitchfork' ? 'collinear' : 'degenerate' };
  return { doc: { ...doc, drawings: [...doc.drawings, drawing] } };
}

export function findDrawing(doc: DrawingDoc, id: string): Drawing | undefined {
  return doc.drawings.find((d) => d.id === id);
}

export function patchDrawing(doc: DrawingDoc, id: string, patch: Partial<Drawing>): Result {
  const current = findDrawing(doc, id);
  if (!current) return { refused: 'not-found' };
  if (current.locked && !('locked' in patch) && !('hidden' in patch)) return { refused: 'locked' };
  const next = { ...current, ...patch };
  if (degenerate(next.kind, next.points)) return { refused: 'degenerate' };
  return { doc: { ...doc, drawings: doc.drawings.map((d) => (d.id === id ? next : d)) } };
}

export function removeDrawing(doc: DrawingDoc, id: string): Result {
  const current = findDrawing(doc, id);
  if (!current) return { refused: 'not-found' };
  if (current.locked) return { refused: 'locked' };
  return { doc: { ...doc, drawings: doc.drawings.filter((d) => d.id !== id) } };
}

export function clearAll(doc: DrawingDoc): DrawingDoc {
  return { ...doc, drawings: [], groups: [] };
}

export function setHiddenAll(doc: DrawingDoc, hidden: boolean): DrawingDoc {
  return { ...doc, hiddenAll: hidden };
}

export function groupDrawings(doc: DrawingDoc, ids: readonly string[], group: Group): Result {
  const members = doc.drawings.filter((d) => ids.includes(d.id));
  if (members.length === 0) return { refused: 'not-found' };
  if (members.some((d) => d.locked)) return { refused: 'locked' };
  return {
    doc: {
      ...doc,
      groups: [...doc.groups.filter((g) => g.id !== group.id), group],
      drawings: doc.drawings.map((d) => (ids.includes(d.id) ? { ...d, groupId: group.id } : d)),
    },
  };
}

export function setGroupHidden(doc: DrawingDoc, groupId: string, hidden: boolean): DrawingDoc {
  return { ...doc, groups: doc.groups.map((g) => (g.id === groupId ? { ...g, hidden } : g)) };
}

export function isVisible(doc: DrawingDoc, drawing: Drawing): boolean {
  if (doc.hiddenAll || drawing.hidden) return false;
  const group = drawing.groupId ? doc.groups.find((g) => g.id === drawing.groupId) : undefined;
  return !group?.hidden;
}

export function shiftPoints(
  points: readonly Pt[],
  barTimes: readonly number[],
  deltaBars: number,
  deltaPrice: Decimal,
  tick: Decimal,
): Pt[] | Refusal {
  const delta = dec(deltaPrice);
  if (delta === null) return 'bad-price';
  const out: Pt[] = [];
  for (const p of points) {
    const time = shiftedTime(barTimes, p.time, deltaBars);
    if (time === null) return 'outside-bars';
    const price = dec(p.price);
    if (price === null) return 'bad-price';
    const moved = roundToTick(add(price, delta), tick);
    if (moved === null) return 'bad-tick';
    out.push({ time, price: moved });
  }
  return out;
}

function shiftedTime(barTimes: readonly number[], time: number, deltaBars: number): number | null {
  if (deltaBars === 0) return time;
  const from = barPlaceAt(barTimes, time);
  if (from === null) return null;
  const [start, end] = [timeAtPlace(barTimes, from), timeAtPlace(barTimes, from + deltaBars)];
  if (start === null || end === null || end + time - start < 0) return null;
  return end + time - start;
}

export function barIndexAt(barTimes: readonly number[], time: number): number | null {
  const place = barPlaceAt(barTimes, time);
  return place === null || place < 0 ? null : place;
}

const STEP_SAMPLE = 20;

function barStep(barTimes: readonly number[]): number | null {
  let step: number | null = null;
  for (let i = Math.max(1, barTimes.length - STEP_SAMPLE); i < barTimes.length; i += 1) {
    const gap = barTimes[i]! - barTimes[i - 1]!;
    if (gap > 0 && (step === null || gap < step)) step = gap;
  }
  return step;
}

export function barPlaceAt(barTimes: readonly number[], time: number): number | null {
  const [first, last] = [barTimes[0], barTimes[barTimes.length - 1]];
  if (first === undefined || last === undefined) return null;
  if (time >= first && time <= last) return barHolding(barTimes, time);
  const step = barStep(barTimes);
  if (step === null) return null;
  return time < first ? Math.floor((time - first) / step) : barTimes.length - 1 + Math.floor((time - last) / step);
}

export function timeAtPlace(barTimes: readonly number[], place: number): number | null {
  const within = barTimes[place];
  if (within !== undefined) return within;
  const step = barStep(barTimes);
  if (step === null) return null;
  return place < 0 ? barTimes[0]! + place * step : barTimes[barTimes.length - 1]! + (place - barTimes.length + 1) * step;
}

export function placeToX(barTimes: readonly number[], place: number, xOf: (time: number) => number | null): number | null {
  const within = barTimes[place];
  if (within !== undefined) return xOf(within);
  const edge = place < 0 ? 0 : barTimes.length - 1;
  const [at, spacing] = [barTimes[edge] === undefined ? null : xOf(barTimes[edge]), barSpacing(barTimes, edge, xOf)];
  return at === null || spacing === null ? null : at + (place - edge) * spacing;
}

export function xToPlace(barTimes: readonly number[], x: number, xOf: (time: number) => number | null): number | null {
  const last = barTimes.length - 1;
  const [left, right] = last < 1 ? [null, null] : [xOf(barTimes[0]!), xOf(barTimes[last]!)];
  if (left === null || right === null) return null;
  const edge = x < left ? 0 : last;
  const spacing = barSpacing(barTimes, edge, xOf);
  return spacing === null ? null : edge + Math.round((x - (edge === 0 ? left : right)) / spacing);
}

function barSpacing(barTimes: readonly number[], edge: number, xOf: (time: number) => number | null): number | null {
  const [a, b] = edge === 0 ? [barTimes[0], barTimes[1]] : [barTimes[edge - 1], barTimes[edge]];
  if (a === undefined || b === undefined) return null;
  const [from, to] = [xOf(a), xOf(b)];
  return from === null || to === null || to <= from ? null : to - from;
}

function barHolding(barTimes: readonly number[], time: number): number {
  let lo = 0;
  let hi = barTimes.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (barTimes[mid]! <= time) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export function parseDoc(value: unknown): DrawingDoc | null {
  if (typeof value !== 'object' || value === null) return null;
  const v = value as Partial<DrawingDoc>;
  if (v.version !== 1 || !Array.isArray(v.drawings) || !Array.isArray(v.groups)) return null;
  const drawings: Drawing[] = [];
  for (const d of v.drawings) {
    const ok = validDrawing(d);
    if (ok) drawings.push(ok);
  }
  const groups = v.groups.filter(
    (g): g is Group =>
      typeof g === 'object' && g !== null && typeof g.id === 'string' && typeof g.name === 'string' && typeof g.hidden === 'boolean',
  );
  return { version: 1, drawings, groups, hiddenAll: v.hiddenAll === true };
}

function validDrawing(value: unknown): Drawing | null {
  if (typeof value !== 'object' || value === null) return null;
  const d = value as Drawing;
  if (typeof d.id !== 'string' || !KIND_KEYS.includes(d.kind) || !TONES.includes(d.tone)) return null;
  if (!Array.isArray(d.points) || d.points.length === 0) return null;
  for (const p of d.points) {
    if (typeof p !== 'object' || p === null || !Number.isInteger(p.time) || dec(p.price) === null) return null;
  }
  if (typeof d.locked !== 'boolean' || typeof d.hidden !== 'boolean') return null;
  if (d.pane !== undefined && !(Number.isInteger(d.pane) && d.pane >= 1 && PANE_KINDS.includes(d.kind))) return null;
  if (d.size !== undefined && !TEXT_SIZES.includes(d.size)) return null;
  return d;
}
