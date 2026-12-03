/**
 * `useDrawings(host, bars, options)`: the drawing state of one chart. It places, selects, drags, erases and brushes drawings
 * on the workbench chart the host gives it, keeps the undo history, and stores the document on this device.
 *
 * Coordinates: a click or a pointer position is turned into a bar (the loaded bar nearest the logical index) and a decimal
 * price at the tick size; with magnet on, the price snaps to that bar's open, high, low or close within the sensitivity.
 * The points are stored as bar times and decimal prices; the canvas only ever sees them re-planned for the current view.
 */
import { useMemo, useReducer, useRef, useState } from 'react';
import {
  useAttributeChanges,
  usePointerFollow,
  useSeriesPrimitive,
  useTouchAction,
  type FollowContext,
} from '../../../shared/chart-drawing';
import { chartValue } from '../../../shared/chart-value';
import { useSaveOnChange } from '../../../shared/device-save';
import { useEventListener } from '../../../shared/outside';
import type { Candle } from '../../../data/types';
import type { ChartHost, ChartSeries } from '../chart-host';
import { drawingsCopy } from './copy';
import { barPrices, magnetSnap, type Pt, type Refusal } from './geometry';
import { figureLines } from './figures';
import { OWNER_VALUE_UNSET } from '../owner-values';
import { dec, diffAtTick, priceFromNumber, type Decimal } from './decimal';
import {
  addDrawing,
  barIndexAt,
  blankCapRefusal,
  clearAll as clearDoc,
  findDrawing,
  groupDrawings,
  isRefused,
  isVisible,
  allowedOnPane,
  makeDrawing,
  patchDrawing,
  SIZE_DEFAULT,
  TEXT_SIZES,
  TONES,
  pointsNeeded,
  removeDrawing,
  setGroupHidden,
  setHiddenAll,
  shiftPoints,
  type Drawing,
  type DrawingDoc,
  type DrawingKind,
  type DrawingLimits,
  type ModelRefusal,
  type PatternVariant,
  type Tone,
} from './model';
import { canRedo, canUndo, commit, redo as redoHistory, startHistory, undo as undoHistory, type History } from './history';
import { DrawingsPrimitive } from './primitive';
import { drawingsKey, readDoc, writeDoc } from './store';
import { isCursorTool, toolKind, type ToolId } from './tools';

/**
 * What a check can read from the chart element: each drawing's pane, its painted lines, handles and texts (the font and
 * colour the canvas was given) in pixels from the chart's top left, and a price's height on the price pane.
 */
interface DrawnReadback {
  readDrawnLines?: () => Array<{
    id: string;
    pane: number;
    lines: Array<[number, number, number, number]>;
    handles: Array<{ x: number; y: number; index: number | 'middle' }>;
    texts: Array<{ text: string; x: number; y: number; font: string; colour: string }>;
  }>;
  readPriceY?: (price: number) => number | null;
  /** Each pane's index, top and height in the chart element's pixels, as the drawings read them. */
  readPaneBoxes?: () => Array<{ index: number; top: number; height: number }>;
}

/** One pane of the chart as laid out now: its index, its top and height in the chart element's pixels, and its scale. */
interface PaneBox {
  index: number;
  top: number;
  height: number;
  /** The series whose scale gives the pane's values: the main series on the price pane, the pane's first study series below. */
  series: ChartSeries | null;
}

/** The panes of a host, top to bottom. Without the library's pane list (a test host), the whole element is the price pane. */
function paneBoxes(host: ChartHost): PaneBox[] {
  const panes = typeof host.chart.panes === 'function' ? host.chart.panes() : [];
  const rects: Array<{ index: number; rect: DOMRect; series: ChartSeries | null }> = [];
  for (const pane of panes) {
    const index = pane.paneIndex();
    const el = typeof pane.getHTMLElement === 'function' ? pane.getHTMLElement() : null;
    if (!el) continue;
    const series = index === 0 ? host.main : ((typeof pane.getSeries === 'function' ? pane.getSeries() : [])[0] ?? null);
    rects.push({ index, rect: el.getBoundingClientRect(), series });
  }
  // Heights are measured from the price pane's own top, which the chart element's pixels start at (the library reads the
  // price pane in the element's own pixels); an indicator pane's top is its distance below that.
  const origin = rects.find((r) => r.index === 0)?.rect.top ?? host.element.getBoundingClientRect().top;
  const boxes: PaneBox[] = rects.map(({ index, rect, series }) => ({ index, top: rect.top - origin, height: rect.height, series }));
  if (boxes.length === 0) boxes.push({ index: 0, top: 0, height: Number.POSITIVE_INFINITY, series: host.main });
  return boxes;
}

/**
 * A pointer's position in an element's pixels, read the way the chart's crosshair reads it, so a drawing lands where the
 * crosshair reads. The chart reads a mouse or pen from the browser's mouse events, whose page position the browser
 * gives in whole pixels (Chromium cuts the fraction off: a pointer at 595.5 is a mouse event at 595), and a touch from touch
 * events, whose position keeps its fraction. A pointer event keeps the fraction for every kind, so a chart that starts on a
 * fractional pixel would read a mouse half a pixel from where its crosshair does.
 */
function chartPixel(e: Pick<PointerEvent, 'clientX' | 'clientY' | 'pointerType'>, rect: Pick<DOMRect, 'left' | 'top'>) {
  const whole = e.pointerType !== 'touch';
  const x = whole ? Math.trunc(e.clientX) : e.clientX;
  const y = whole ? Math.trunc(e.clientY) : e.clientY;
  return { x: x - rect.left, y: y - rect.top };
}

/** The pane under a height in the chart element: the price pane above the first pane's top, the last one below the end. */
function paneAt(boxes: readonly PaneBox[], y: number): PaneBox {
  for (const box of boxes) if (y >= box.top && y < box.top + box.height) return box;
  return y < (boxes[0]?.top ?? 0) ? boxes[0]! : boxes[boxes.length - 1]!;
}

/** The magnet's sensitivity in pixels: a UI default, shown in the panel. Blank (null) turns the magnet off. */
export const MAGNET_SENSITIVITY_DEFAULT = 8;
/** Distance in pixels a brush stroke samples its next point at. */
const BRUSH_STEP_PX = 3;
/** A press that travels more than this many pixels is a pan or a drag, never a click. */
const PAN_SLOP_PX = 5;
/** The marks the studies write on the chart element when they lay out their indicator panes. */
const STUDY_PANE_MARKS = ['data-study-panes', 'data-study-pane-layout'] as const;

type Translate = (key: string, vars?: Record<string, string>) => string;

export interface DrawingsOptions {
  userId: string | null;
  workbench: string;
  symbol: string;
  /** The market's tick size as a decimal string. */
  tickSize: string;
  /** Owner-set limits. Blank refuses. */
  limits: DrawingLimits;
  magnetSensitivityPx?: number | null;
  /** Defaults to this device's local storage; tests pass their own. */
  storage?: Pick<Storage, 'getItem' | 'setItem'> | null;
  /**
   * Kept with the account instead of on this device (the perp desk): the drawings as the account holds them, and the
   * write of each committed change, which answers whether the account stored it. Read once, when the tools mount.
   */
  account?: AccountDrawings;
  /** Whether a new drawing snaps to the bars' prices, as the desk kept it (read once, when the tools mount), and its keeping. */
  snap?: KeptSnap;
  newId?: () => string;
}

/** Drawings kept with the account: what it holds, and a write that says whether it was stored. */
export interface AccountDrawings {
  doc: DrawingDoc;
  save: (doc: DrawingDoc) => Promise<boolean>;
}

export interface KeptSnap {
  on: boolean;
  keep: (on: boolean) => void;
}

export interface DrawingsApi {
  /** The document as it is shown (a drag in progress is shown before it is committed). */
  doc: DrawingDoc;
  tool: ToolId;
  setTool(tool: ToolId): void;
  selectedId: string | null;
  select(id: string | null): void;
  selected: Drawing | null;
  /** The hint for the tool in use (what to click next). */
  hint: string;
  /** The last refusal, in plain words, until the next action. */
  notice: string | null;
  /** The typed code of an owner-limit note (OWNER_VALUE_UNSET, OWNER_VALUE_UNAVAILABLE), or null. */
  noticeCode: string | null;
  clearNotice(): void;
  canUndo: boolean;
  canRedo: boolean;
  undo(): void;
  redo(): void;
  deleteSelected(): void;
  remove(id: string): void;
  setLocked(id: string, locked: boolean): void;
  setHidden(id: string, hidden: boolean): void;
  setText(id: string, text: string): void;
  setTextValue(text: string): void;
  textValue: string;
  /** The size and colour a new text takes, and the change of a placed text's size or colour. */
  textSize: number;
  setTextSize(size: number): void;
  textTone: Tone;
  setTextTone(tone: Tone): void;
  setSize(id: string, size: number): void;
  setTone(id: string, tone: Tone): void;
  setLevels(id: string, levels: readonly string[]): void;
  magnet: boolean;
  setMagnet(on: boolean): void;
  magnetAvailable: boolean;
  /** The tool stays picked after each drawing, until another is. */
  continuous: boolean;
  setContinuous(on: boolean): void;
  checked: readonly string[];
  toggleChecked(id: string): void;
  groupChecked(): void;
  toggleGroupHidden(groupId: string): void;
  hideAll(): void;
  hiddenAll: boolean;
  clearAll(): void;
  /** False when the last write to this device failed: the drawings stay on screen and can be saved again. */
  saved: boolean;
  retrySave(): void;
  /** The drawings as the tree lists them, all of them (hidden ones too). */
  drawings: readonly Drawing[];
  /** A drawing's figures as lines: Fibonacci levels, position risk and reward, measure bars and price difference. */
  figures(drawing: Drawing): string[];
}

type Action = { type: 'commit'; doc: DrawingDoc } | { type: 'undo' } | { type: 'redo' };
const reduceHistory = (h: History<DrawingDoc>, action: Action): History<DrawingDoc> =>
  action.type === 'commit' ? commit(h, action.doc) : action.type === 'undo' ? undoHistory(h) : redoHistory(h);

const safeStorage = (): Pick<Storage, 'getItem' | 'setItem'> | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

const defaultId = () => `dr-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** The copy key of each refusal, and the typed code a refusal about an owner limit carries (as the grid's notes do). */
const REFUSAL_KEY = {
  'cap-unset': 'Refused cap-unset',
  'cap-loading': 'Refused cap-loading',
  'cap-unavailable': 'Refused cap-unavailable',
  'cap-reached': 'Refused cap-reached',
  degenerate: 'Refused degenerate',
  collinear: 'Refused collinear',
  locked: 'Refused locked',
  'not-found': 'Refused not-found',
  'outside-bars': 'Refused outside-bars',
  'bad-price': 'Refused bad-price',
  'bad-tick': 'Refused bad-tick',
  'bad-levels': 'Refused bad-levels',
  'brush-cap-unset': 'Refused brush-cap-unset',
  'brush-cap-loading': 'Refused brush-cap-loading',
  'brush-cap-unavailable': 'Refused brush-cap-unavailable',
  'wrong-side': 'Refused wrong-side',
  'pane-not-allowed': 'Refused pane-not-allowed',
  'bad-size': 'Refused bad-size',
  'no-risk': 'Refused no-risk',
} as const satisfies Partial<Record<ModelRefusal | Refusal, string>>;

const OWNER_VALUE_UNAVAILABLE = 'trade.chart.owner_value_unavailable' as const;

/** The typed code for a refusal caused by an owner limit: unset is the owner's blank, unavailable is a failed read. */
const REFUSAL_CODE: Partial<Record<ModelRefusal | Refusal, string>> = {
  'cap-unset': OWNER_VALUE_UNSET,
  'brush-cap-unset': OWNER_VALUE_UNSET,
  'cap-unavailable': OWNER_VALUE_UNAVAILABLE,
  'brush-cap-unavailable': OWNER_VALUE_UNAVAILABLE,
};

type Refused = { refused: ModelRefusal | Refusal };
const isPointRefusal = (value: unknown): value is Refused => typeof value === 'object' && value !== null && 'refused' in value;

export function useDrawings(host: ChartHost | null, bars: readonly Candle[], options: DrawingsOptions): DrawingsApi {
  const { t: copyT } = drawingsCopy.useCopy();
  // Keys are checked where they are written (the catalogue); the canvas labels pass computed keys through this one type.
  const t = copyT as unknown as Translate;
  const storage = options.storage !== undefined ? options.storage : safeStorage();
  const storageKey = drawingsKey(options.userId, options.workbench, options.symbol);
  const newId = options.newId ?? defaultId;
  const sensitivity = options.magnetSensitivityPx === undefined ? MAGNET_SENSITIVITY_DEFAULT : options.magnetSensitivityPx;

  const account = options.account;
  const [hist, dispatch] = useReducer(reduceHistory, undefined, () => startHistory(account ? account.doc : readDoc(storage, storageKey)));
  const liveRef = useRef<DrawingDoc | null>(null);
  const [live, setLive] = useState<DrawingDoc | null>(null);
  const doc = live ?? hist.present;

  const [tool, setToolState] = useState<ToolId>('cursor');
  const [continuous, setContinuous] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [checked, setChecked] = useState<string[]>([]);
  const [magnetOn, setMagnetOn] = useState(options.snap?.on ?? false);
  const [textValue, setTextValue] = useState('Text');
  const [textSize, setTextSize] = useState(SIZE_DEFAULT);
  const [textTone, setTextTone] = useState<Tone>('text');
  const [notice, setNoticeText] = useState<string | null>(null);
  const [noticeCode, setNoticeCode] = useState<string | null>(null);
  /** Show a note; a note about an owner limit carries its typed code, and any other note carries none. */
  const setNotice = (text: string | null, code: string | null = null) => {
    setNoticeText(text);
    setNoticeCode(text === null ? null : code);
  };
  const [draftCount, setDraftCount] = useState(0);
  const [saved, setSaved] = useState(true);

  const primitive = useMemo(() => new DrawingsPrimitive(), []);
  /** One primitive per indicator pane that holds a series, attached to that series, keyed by the pane's index. */
  const panePrims = useRef(new Map<number, { primitive: DrawingsPrimitive; series: ChartSeries }>());
  /** The pane the drawing being placed is on (its first click's pane). */
  const draftPaneRef = useRef(0);
  const barTimes = useMemo(() => bars.map((b) => Math.floor(b.t / 1000)), [bars]);
  const draftRef = useRef<Pt[]>([]);
  const cursorRef = useRef<{ x: number; y: number } | null>(null);
  /** The pixel a brush stroke last sampled a point at (the next is taken a few pixels on). Its own: the pointer's latest
   * position (`cursorRef`) is written on every move, before the stroke's own handler reads it. */
  const brushPxRef = useRef<{ x: number; y: number } | null>(null);
  const suppressClickRef = useRef(false);
  const magnet = magnetOn && sensitivity !== null;

  // Handlers read the latest render through this ref, so the chart subscriptions never go stale.
  const latest = useRef({
    doc,
    tool,
    selectedId,
    bars,
    barTimes,
    host,
    tickSize: options.tickSize,
    limits: options.limits,
    continuous,
    magnet,
    sensitivity,
    textValue,
    textSize,
    textTone,
    t,
  });
  latest.current = {
    doc,
    tool,
    selectedId,
    bars,
    barTimes,
    host,
    tickSize: options.tickSize,
    limits: options.limits,
    continuous,
    magnet,
    sensitivity,
    textValue,
    textSize,
    textTone,
    t,
  };

  const showRefusal = (reason: ModelRefusal | Refusal) => {
    const key = REFUSAL_KEY[reason as keyof typeof REFUSAL_KEY];
    setNotice(key ? latest.current.t(key) : latest.current.t('Refused bad-price'), REFUSAL_CODE[reason] ?? null);
  };

  /** Commit one step to the history (one placed drawing, one drag, one deletion). */
  const commitDoc = (next: DrawingDoc) => {
    liveRef.current = null;
    setLive(null);
    dispatch({ type: 'commit', doc: next });
  };

  const applyResult = (result: { doc: DrawingDoc } | { refused: ModelRefusal }): boolean => {
    if (isRefused(result)) {
      showRefusal(result.refused);
      return false;
    }
    commitDoc(result.doc);
    return true;
  };

  /** The panes as laid out now (the price pane alone before the chart is ready). */
  const boxes = (): PaneBox[] => {
    const h = latest.current.host;
    return h ? paneBoxes(h) : [{ index: 0, top: 0, height: Number.POSITIVE_INFINITY, series: null }];
  };
  /** The pane at a height in the chart element, or the given pane (a placement or a drag stays on its own pane). */
  const boxFor = (y: number, pane?: number): PaneBox | null => {
    const all = boxes();
    return pane === undefined ? paneAt(all, y) : (all.find((b) => b.index === pane) ?? null);
  };

  /**
   * The chart point under a pixel: the nearest loaded bar and the decimal value at that height on the pane's own scale (the
   * price on the price pane, the indicator's value on an indicator pane), at the tick size. On the price pane the magnet
   * snaps to the bar's open, high, low or close.
   */
  const pointAt = (x: number, y: number, pane?: number): Pt | Refused => {
    const L = latest.current;
    const h = L.host;
    if (!h) return { refused: 'bad-price' };
    const logical = h.chart.timeScale().coordinateToLogical(x);
    if (logical === null) return { refused: 'outside-bars' };
    const index = Math.round(logical);
    const bar = L.bars[index];
    if (!bar || index < 0) return { refused: 'outside-bars' };
    const box = boxFor(y, pane);
    const series = box?.index === 0 || !box ? h.main : box.series;
    if (!series) return { refused: 'bad-price' };
    const localY = y - (box?.top ?? 0);
    const raw = series.coordinateToPrice(localY);
    if (raw === null) return { refused: 'bad-price' };
    let price = priceFromNumber(raw, L.tickSize);
    if (price === null) return { refused: 'bad-tick' };
    if (L.magnet && L.sensitivity !== null && (box?.index ?? 0) === 0) {
      const snapped = magnetSnap(barPrices(bar), localY, (p) => h.main.priceToCoordinate(chartValue(p)), L.sensitivity);
      if (snapped !== null) price = snapped;
    }
    return { time: L.barTimes[index]!, price };
  };

  /** What is under a pixel: the drawings of the pane at that height, hit in that pane's pixels. */
  const hitAt = (x: number, y: number) => {
    const box = boxFor(y);
    if (!box || box.index === 0) return primitive.hit(x, y - (box?.top ?? 0));
    return panePrims.current.get(box.index)?.primitive.hit(x, y - box.top) ?? null;
  };

  /**
   * Keep one primitive on each indicator pane that holds a series. A pane whose series changed (the studies were drawn
   * again) gets its primitive moved to the new series; a pane that is gone loses its primitive.
   */
  const syncPanes = () => {
    const h = latest.current.host;
    const want = new Map<number, ChartSeries>();
    if (h) for (const box of paneBoxes(h)) if (box.index > 0 && box.series) want.set(box.index, box.series);
    for (const [index, entry] of panePrims.current) {
      if (want.get(index) === entry.series) continue;
      try {
        entry.series.detachPrimitive(entry.primitive);
      } catch {
        /* The series is already removed with its pane. */
      }
      panePrims.current.delete(index);
    }
    for (const [index, series] of want) {
      if (panePrims.current.has(index)) continue;
      const pane = new DrawingsPrimitive();
      pane.bind(series);
      series.attachPrimitive(pane);
      panePrims.current.set(index, { primitive: pane, series });
    }
  };

  const refreshPrimitive = () => {
    const L = latest.current;
    syncPanes();
    const visible = L.doc.drawings.filter((d) => isVisible(L.doc, d));
    let preview: Drawing | null = null;
    const kind = toolKind(L.tool);
    if (kind && draftRef.current.length > 0) {
      const points = [...draftRef.current];
      if (cursorRef.current) {
        const at = pointAt(cursorRef.current.x, cursorRef.current.y, draftPaneRef.current);
        if (!isPointRefusal(at)) points.push(at);
      }
      preview = makeDrawing('preview', kind.kind, points, {
        variant: kind.variant,
        text: L.textValue,
        size: L.textSize,
        tone: L.textTone,
        pane: draftPaneRef.current,
      });
    }
    const paneOf = (d: Drawing) => d.pane ?? 0;
    const stateFor = (pane: number) => ({
      drawings: visible.filter((d) => paneOf(d) === pane),
      selectedId: L.selectedId,
      preview: preview && paneOf(preview) === pane ? preview : null,
      tick: L.tickSize,
      barTimes: L.barTimes,
      t: (key: string, vars?: Record<string, string>) => L.t(key, vars),
    });
    primitive.set(stateFor(0));
    for (const [index, entry] of panePrims.current) entry.primitive.set(stateFor(index));
  };

  const setDraft = (points: Pt[]) => {
    draftRef.current = points;
    setDraftCount(points.length);
  };

  const setTool = (next: ToolId) => {
    setDraft([]);
    setToolState(next);
    setNotice(null);
  };

  // Placement: one click per point; the drawing completes when it has the points it needs.
  const finishPlacement = (kind: DrawingKind, variant: PatternVariant | undefined, points: Pt[]) => {
    const L = latest.current;
    const drawing = makeDrawing(newId(), kind, points, {
      variant,
      text: L.textValue,
      size: L.textSize,
      tone: L.textTone,
      pane: draftPaneRef.current,
    });
    const ok = applyResult(addDrawing(latest.current.doc, drawing, latest.current.limits));
    setDraft([]);
    if (ok) {
      setSelectedId(drawing.id);
      setNotice(null);
      if (!latest.current.continuous) setToolState('cursor');
    }
  };

  const placePoint = (kind: DrawingKind, variant: PatternVariant | undefined, at: Pt) => {
    const points = [...draftRef.current, at];
    if (points.length < pointsNeeded(kind, variant)) setDraft(points);
    else finishPlacement(kind, variant, points);
    refreshPrimitive();
  };

  const handleClick = (x: number, y: number) => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    const L = latest.current;
    const current = L.tool;
    if (isCursorTool(current)) {
      const hit = hitAt(x, y);
      if (current === 'eraser') {
        if (hit) {
          const result = removeDrawing(L.doc, hit.id);
          if (applyResult(result) && L.selectedId === hit.id) setSelectedId(null);
        }
        return;
      }
      setSelectedId(hit?.id ?? null);
      setNotice(null);
      return;
    }
    const kind = toolKind(current);
    if (!kind || kind.kind === 'brush') return;
    // The first click picks the pane; the drawing's other points are read on that same pane.
    if (draftRef.current.length === 0) {
      const pane = boxFor(y)?.index ?? 0;
      if (!allowedOnPane(kind.kind, pane)) {
        showRefusal('pane-not-allowed');
        return;
      }
      draftPaneRef.current = pane;
    }
    const at = pointAt(x, y, draftPaneRef.current);
    if (isPointRefusal(at)) {
      showRefusal(at.refused);
      return;
    }
    placePoint(kind.kind, kind.variant, at);
  };

  // Pointer work on the chart element: dragging a handle or the whole drawing, and brush strokes. Each element and chart
  // starts with no gesture and no press.
  type Drag =
    | {
        mode: 'handle' | 'middle';
        id: string;
        index: number | 'middle';
        startTime: number;
        startPrice: Decimal;
        startPoints: Pt[];
        startDoc: DrawingDoc;
        pane: number;
      }
    | { mode: 'brush' }
    | { mode: 'place'; start: Pt; pane: number; drawing: boolean };
  type Press = { drag: Drag | null; downAt: { x: number; y: number } | null };
  type Gesture = FollowContext<ChartHost['chart'], Press>;
  const local = (g: Gesture, e: PointerEvent) => {
    return chartPixel(e, g.element.getBoundingClientRect());
  };
  const freeze = (g: Gesture, on: boolean) => g.owner.applyOptions({ handleScroll: !on, handleScale: !on });

  const finishBrush = (g: Gesture) => {
    const stroke = draftRef.current;
    setDraft([]);
    g.session.drag = null;
    freeze(g, false);
    // The cancel listener stays until the next release or cancel, as it always has.
    g.unfollow(['pointermove', 'pointerup']);
    if (stroke.length >= 2) {
      const L = latest.current;
      const result = addDrawing(L.doc, makeDrawing(newId(), 'brush', stroke), L.limits);
      applyResult(result);
      setSelectedId(isRefused(result) ? null : (result.doc.drawings[result.doc.drawings.length - 1]?.id ?? null));
    }
    refreshPrimitive();
  };

  const dropGesture = (g: Gesture) => {
    const drag = g.session.drag;
    g.unfollow();
    freeze(g, false);
    g.session.downAt = null;
    suppressClickRef.current = true;
    if (drag?.mode === 'brush' || (drag?.mode === 'place' && drag.drawing)) setDraft([]);
    g.session.drag = null;
    liveRef.current = null;
    setLive(null);
    refreshPrimitive();
  };

  usePointerFollow<ChartHost['chart'], Press>(host?.element, host?.chart, {
    session: () => ({ drag: null, downAt: null }),
    onMove: (e, g) => {
      const d = g.session.drag;
      if (!d) return;
      const { x, y } = local(g, e);
      if (d.mode === 'place') {
        const from = g.session.downAt;
        if (!d.drawing) {
          if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) <= PAN_SLOP_PX) return;
          d.drawing = true;
          suppressClickRef.current = true;
          draftPaneRef.current = d.pane;
          setDraft([d.start]);
        }
        cursorRef.current = { x, y };
        refreshPrimitive();
        return;
      }
      if (d.mode === 'brush') {
        const cap = latest.current.limits.brushPointCap;
        if (cap === null) return;
        const last = draftRef.current[draftRef.current.length - 1];
        const at = pointAt(x, y, 0);
        if (isPointRefusal(at) || (last && last.time === at.time && last.price === at.price)) return;
        const lastPx = brushPxRef.current;
        if (lastPx && Math.hypot(lastPx.x - x, lastPx.y - y) < BRUSH_STEP_PX) return;
        brushPxRef.current = { x, y };
        draftRef.current = [...draftRef.current, at];
        if (draftRef.current.length >= cap) {
          setNotice(latest.current.t('Refused brush-cap-reached'));
          finishBrush(g);
          return;
        }
        refreshPrimitive();
        return;
      }
      const at = pointAt(x, y, d.pane);
      if (isPointRefusal(at)) return;
      const L = latest.current;
      let points: Pt[];
      if (d.index === 'middle') {
        const from = barIndexAt(L.barTimes, d.startTime);
        const to = barIndexAt(L.barTimes, at.time);
        if (from === null || to === null) {
          showRefusal('outside-bars');
          return;
        }
        const deltaBars = to - from;
        const deltaPrice = diffAtTick(d.startPrice, at.price, L.tickSize);
        if (deltaPrice === null) return;
        const shifted = shiftPoints(d.startPoints, L.barTimes, deltaBars, deltaPrice, L.tickSize);
        if (typeof shifted === 'string') {
          showRefusal(shifted);
          return;
        }
        points = shifted;
      } else {
        const index = d.index;
        points = d.startPoints.map((p, i) => (i === index ? { time: at.time, price: at.price } : p));
      }
      const next = patchDrawing(d.startDoc, d.id, { points });
      if (isRefused(next)) {
        showRefusal(next.refused);
        return;
      }
      liveRef.current = next.doc;
      setLive(next.doc);
      refreshPrimitive();
    },
    // A cancelled gesture (the browser takes a touch for scrolling) ends like a release, but commits nothing: the drag or the
    // stroke is dropped, the chart is unfrozen, and the press is forgotten so no later release places a point.
    onCancel: (_e, g) => dropGesture(g),
    onUp: (e, g) => {
      g.unfollow();
      freeze(g, false);
      const drag = g.session.drag;
      if (!drag) return;
      if (drag.mode === 'brush') {
        finishBrush(g);
        return;
      }
      if (drag.mode === 'place') {
        g.session.drag = null;
        const kind = toolKind(latest.current.tool);
        if (!drag.drawing || !kind || draftRef.current.length === 0) return;
        const { x, y } = local(g, e);
        const at = pointAt(x, y, drag.pane);
        if (isPointRefusal(at)) {
          showRefusal(at.refused);
          setDraft([]);
          refreshPrimitive();
        } else placePoint(kind.kind, kind.variant, at);
        return;
      }
      const moved = liveRef.current;
      g.session.drag = null;
      if (moved) commitDoc(moved);
      refreshPrimitive();
    },
    onDown: (e, g) => {
      if (e.isPrimary === false && g.session.drag?.mode === 'place') {
        dropGesture(g);
        return;
      }
      // A press starts a fresh gesture: a click that follows is only a placement if the pointer did not travel.
      suppressClickRef.current = false;
      g.session.downAt = { x: e.clientX, y: e.clientY };
      if (e.button !== 0) return;
      const L = latest.current;
      const { x, y } = local(g, e);
      if (isCursorTool(L.tool) && L.tool !== 'eraser') {
        const hit = hitAt(x, y);
        if (!hit || hit.handle === undefined) return;
        const d = findDrawing(L.doc, hit.id);
        if (!d) return;
        suppressClickRef.current = true;
        setSelectedId(hit.id);
        if (d.locked) {
          showRefusal('locked');
          return;
        }
        const pane = d.pane ?? 0;
        const at = pointAt(x, y, pane);
        if (isPointRefusal(at)) return;
        g.session.drag = {
          pane,
          mode: hit.handle === 'middle' ? 'middle' : 'handle',
          id: hit.id,
          index: hit.handle,
          startTime: at.time,
          startPrice: at.price,
          startPoints: d.points,
          startDoc: L.doc,
        };
        freeze(g, true);
      } else if (toolKind(L.tool)?.kind === 'brush') {
        if ((boxFor(y)?.index ?? 0) !== 0) {
          showRefusal('pane-not-allowed');
          return;
        }
        if (L.limits.brushPointCap === null) {
          showRefusal(blankCapRefusal(L.limits.brushWhy, true));
          return;
        }
        const at = pointAt(x, y, 0);
        if (isPointRefusal(at)) return;
        suppressClickRef.current = true;
        draftRef.current = [at];
        brushPxRef.current = { x, y };
        g.session.drag = { mode: 'brush' };
        freeze(g, true);
        refreshPrimitive();
      } else {
        const kind = toolKind(L.tool);
        if (!kind || pointsNeeded(kind.kind, kind.variant) < 2 || draftRef.current.length > 0) return;
        const pane = boxFor(y)?.index ?? 0;
        if (!allowedOnPane(kind.kind, pane)) return;
        const at = pointAt(x, y, pane);
        if (isPointRefusal(at)) {
          showRefusal(at.refused);
          return;
        }
        g.session.drag = { mode: 'place', start: at, pane, drawing: false };
        freeze(g, true);
      }
      g.follow();
    },
    // A click is taken on release, not from the chart's click event: the chart drops a click that follows another within
    // a moment, and a placed point must not depend on that. A pan or a drag is never a click.
    onAnyUp: (e, g) => {
      const pressed = g.session.downAt;
      g.session.downAt = null;
      if (!pressed || e.button !== 0) return;
      if (Math.hypot(e.clientX - pressed.x, e.clientY - pressed.y) > PAN_SLOP_PX) suppressClickRef.current = true;
      const { x, y } = local(g, e);
      handleClick(x, y);
    },
    // A cancelled press is no click: nothing is left waiting for a release.
    onAnyCancel: (_e, g) => {
      g.session.downAt = null;
      suppressClickRef.current = true;
    },
    onStop: (g) => freeze(g, false),
  });

  // While a drawing tool is active, the browser must not take a touch for scrolling: the drawing gets the gesture.
  useTouchAction(host?.element, isCursorTool(tool) ? null : 'none');

  // Pointer moves over the chart update the preview of a drawing being placed. They are read in the chart element's pixels,
  // like the clicks, so a preview on an indicator pane is read on that pane.
  useEventListener<PointerEvent>(host?.element, 'pointermove', (e) => {
    cursorRef.current = chartPixel(e, (e.currentTarget as HTMLElement).getBoundingClientRect());
    if (draftRef.current.length > 0) refreshPrimitive();
  });
  useEventListener(host?.element, 'pointerleave', () => {
    cursorRef.current = null;
    if (draftRef.current.length > 0) refreshPrimitive();
  });

  // The studies draw their indicator panes on the same host and mark the element when they do: each change gets the
  // indicator panes' primitives attached again, so drawings on a pane come back with it. When the element goes, every
  // pane's primitive is taken off.
  useAttributeChanges(host?.element, STUDY_PANE_MARKS, refreshPrimitive, () => {
    const prims = panePrims.current;
    for (const entry of prims.values()) {
      try {
        entry.series.detachPrimitive(entry.primitive);
      } catch {
        /* The series is already removed with its pane. */
      }
    }
    prims.clear();
  });

  // The primitive is attached to the main series; a new main series (a chart style change) attaches it again. It is
  // painted whenever what is drawn changes.
  const tickSize = options.tickSize;
  const scene = useMemo(
    () => ({ doc, selectedId, tool, barTimes, tickSize, main: host?.main, magnet, textSize, textTone }),
    [doc, selectedId, tool, barTimes, tickSize, host?.main, magnet, textSize, textTone],
  );
  useSeriesPrimitive<ChartSeries>(host?.main, host?.element, primitive, {
    scene,
    paint: refreshPrimitive,
    onAttach: (el, main) => {
      // The pane the drawings are drawn in, read from the library: the main series' pane, the price pane (0).
      const element = el as HTMLElement & DrawnReadback;
      element.dataset.drawingsPane = String(main.getPane().paneIndex());
      // Read on demand (nothing is written per frame), so a check can measure what is drawn: each drawing's pane, its painted
      // lines, handles and texts in pixels from the chart's top left, and the height a price is drawn at on the price pane.
      element.readDrawnLines = () => {
        const h = latest.current.host;
        const tops = new Map((h ? paneBoxes(h) : []).map((b) => [b.index, b.top]));
        const sources: Array<[number, DrawingsPrimitive]> = [
          [0, primitive],
          ...[...panePrims.current].map(([i, e]) => [i, e.primitive] as [number, DrawingsPrimitive]),
        ];
        return sources.flatMap(([pane, prim]) => {
          const top = tops.get(pane) ?? 0;
          const texts = prim.paintedTexts();
          return prim.current().map((plan) => ({
            id: plan.id,
            pane,
            lines: plan.ops.flatMap((op) =>
              op.op === 'line' ? [[op.x1, op.y1 + top, op.x2, op.y2 + top] as [number, number, number, number]] : [],
            ),
            handles: plan.handles.map((hd) => ({ x: hd.x, y: hd.y + top, index: hd.index })),
            texts: texts
              .filter((tx) => tx.id === plan.id)
              .map((tx) => ({ text: tx.text, x: tx.x, y: tx.y + top, font: tx.font, colour: tx.colour })),
          }));
        });
      };
      element.readPriceY = (price: number) => main.priceToCoordinate(price);
      element.readPaneBoxes = () => {
        const h = latest.current.host;
        return h ? paneBoxes(h).map(({ index, top, height }) => ({ index, top, height })) : [];
      };
    },
    onDetach: (el) => {
      const element = el as HTMLElement & DrawnReadback;
      delete element.dataset.drawingsPane;
      delete element.readDrawnLines;
      delete element.readPriceY;
      delete element.readPaneBoxes;
    },
  });

  // Keyboard: Delete removes the selection, Ctrl+Z and Ctrl+Y or Ctrl+Shift+Z move through history, Escape cancels a placement.
  useEventListener<KeyboardEvent>(typeof window === 'undefined' ? null : window, 'keydown', (e) => {
    const target = e.target as HTMLElement | null;
    if (target && typeof target.closest === 'function' && target.closest('input, textarea, select, [contenteditable="true"]')) return;
    // A dialog on top (the clear-all confirmation) owns the keys: nothing under it is deleted or undone.
    if (document.querySelector('[role="alertdialog"], [role="dialog"]')) return;
    const L = latest.current;
    const mod = e.ctrlKey || e.metaKey;
    if ((e.key === 'Delete' || e.key === 'Backspace') && L.selectedId) {
      e.preventDefault();
      removeById(L.selectedId);
    } else if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) dispatch({ type: 'redo' });
      else dispatch({ type: 'undo' });
    } else if (mod && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      dispatch({ type: 'redo' });
    } else if (e.key === 'Escape') {
      if (draftRef.current.length > 0) {
        setDraft([]);
        refreshPrimitive();
      } else {
        setSelectedId(null);
        if (L.continuous && !e.defaultPrevented) setTool('cursor');
      }
    }
  });

  // Save each committed change to this device or the account. A failed write is shown, never dropped.
  const save = (key: string, value: DrawingDoc): boolean => {
    if (!account) return writeDoc(storage, key, value);
    void account.save(value).then((ok) => {
      if (latest.current.doc === value || !ok) setSaved(ok);
    });
    return true;
  };
  useSaveOnChange(hist.present, storageKey, save, setSaved);

  const removeById = (id: string) => {
    const result = removeDrawing(latest.current.doc, id);
    if (applyResult(result)) setSelectedId((now) => (now === id ? null : now));
  };

  const patch = (id: string, change: Partial<Drawing>) => {
    applyResult(patchDrawing(latest.current.doc, id, change));
  };

  const selected = selectedId ? (doc.drawings.find((d) => d.id === selectedId) ?? null) : null;
  const kind = toolKind(tool);
  const needed = kind ? pointsNeeded(kind.kind, kind.variant) : 0;
  let hint = t('Hint select');
  if (tool === 'eraser') hint = t('Hint eraser');
  else if (tool === 'brush') hint = t('Hint brush');
  else if (kind && kind.kind !== 'brush')
    hint =
      draftCount === 0
        ? t(needed > 1 ? 'Hint first point or drag' : 'Hint first point')
        : t('Hint next point', { done: String(draftCount), needed: String(needed) });

  return {
    doc,
    tool,
    setTool,
    selectedId,
    select: (id) => setSelectedId(id),
    selected,
    hint,
    notice,
    noticeCode,
    clearNotice: () => setNotice(null),
    canUndo: canUndo(hist),
    canRedo: canRedo(hist),
    undo: () => dispatch({ type: 'undo' }),
    redo: () => dispatch({ type: 'redo' }),
    deleteSelected: () => {
      if (selectedId) removeById(selectedId);
    },
    remove: removeById,
    setLocked: (id, locked) => patch(id, { locked }),
    setHidden: (id, hidden) => patch(id, { hidden }),
    setText: (id, text) => patch(id, { text: text.trim() || 'Text' }),
    setTextValue,
    textValue,
    textSize,
    setTextSize: (size) => {
      if (TEXT_SIZES.includes(size)) setTextSize(size);
      else showRefusal('bad-size');
    },
    textTone,
    setTextTone: (tone) => {
      if (TONES.includes(tone)) setTextTone(tone);
    },
    setSize: (id, size) => {
      if (!TEXT_SIZES.includes(size)) {
        showRefusal('bad-size');
        return;
      }
      patch(id, { size });
    },
    setTone: (id, tone) => {
      if (TONES.includes(tone)) patch(id, { tone });
    },
    setLevels: (id, levels) => {
      const cleaned: Decimal[] = [];
      for (const level of levels) {
        const value = level.trim();
        if (dec(value) === null) {
          showRefusal('bad-levels');
          return;
        }
        cleaned.push(value);
      }
      if (cleaned.length === 0) {
        showRefusal('bad-levels');
        return;
      }
      patch(id, { levels: cleaned });
    },
    continuous,
    setContinuous,
    magnet,
    setMagnet: (on) => {
      if (sensitivity === null) return;
      setMagnetOn(on);
      options.snap?.keep(on);
    },
    magnetAvailable: sensitivity !== null,
    checked,
    toggleChecked: (id) => setChecked((now) => (now.includes(id) ? now.filter((x) => x !== id) : [...now, id])),
    groupChecked: () => {
      if (checked.length === 0) {
        setNotice(t('Refused group'));
        return;
      }
      const group = { id: newId(), name: t('Group name', { n: String(latest.current.doc.groups.length + 1) }), hidden: false };
      const result = groupDrawings(latest.current.doc, checked, group);
      if (applyResult(result)) setChecked([]);
    },
    toggleGroupHidden: (groupId) => {
      const group = latest.current.doc.groups.find((g) => g.id === groupId);
      if (group) commitDoc(setGroupHidden(latest.current.doc, groupId, !group.hidden));
    },
    hideAll: () => commitDoc(setHiddenAll(latest.current.doc, !latest.current.doc.hiddenAll)),
    hiddenAll: doc.hiddenAll,
    clearAll: () => {
      setSelectedId(null);
      setChecked([]);
      commitDoc(clearDoc(latest.current.doc));
    },
    saved,
    retrySave: () => setSaved(save(storageKey, latest.current.doc)),
    drawings: doc.drawings,
    figures: (drawing) => figureLines(drawing, options.tickSize, (time) => barIndexAt(barTimes, time), t),
  };
}
