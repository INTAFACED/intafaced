/**
 * Draws the study series on the workbench chart's host. Overlays go on pane 0 with the price; each study that has a
 * sub-pane (oscillators, volume, delta, MACD, Stochastic) gets its own pane, numbered from 1 in the order the studies
 * are listed.
 *
 * The series and panes are rebuilt only when the layout changes: the list of series, their panes, styles or colours, or
 * the tick. Otherwise the new values go into the series already drawn, so a poll never removes a pane (which would reset
 * a pane height the person dragged). Every series and pane this hook added is removed when the layout changes, the host
 * changes or the component unmounts, so nothing is left behind.
 */
import { useContext, useMemo, useRef } from 'react';
import { ChartLookContext, studySeriesLook } from '../chart-look';
import type { ChartHost, ChartSeries } from '../chart-host';
import { priceFormat } from '../../trade/chart/chart-data';
import { colourVar } from './catalogue';
import type { SeriesOut } from './compute';
import { NO_PANES, type PaneLayout } from './model';
import { boxColours } from '../../../shared/box-colours';
import { usePointerFollow } from '../../../shared/chart-drawing';
import { useChartPart } from '../../../shared/chart-part';
import { useWhenSet } from '../../../shared/outside';

/** The colour a token resolves to in the chart's box (`colourVar`). Empty when the token is not set. */
function colorOf(box: Element, token: string): string {
  try {
    return boxColours(box)(colourVar(token));
  } catch {
    return '';
  }
}

/** The study group a series belongs to: the part of its key before the first colon (a study id has no colon). */
const groupOf = (series: SeriesOut): string => series.key.split(':')[0]!;

/**
 * What one drawn layout holds: the host it is on, the layout's signature, its series in order, its indicator panes and
 * the study each one belongs to (index 0 is pane 1).
 */
interface Drawn {
  host: ChartHost;
  signature: string;
  apis: ChartSeries[];
  /** Each series' last-value line and label as drawn. */
  marks: StudyMarks;
  panes: number;
  paneGroups: string[];
}

/**
 * The layout a set of series draws into: every series' key, pane, style and colour, which studies sit on the main pane,
 * and the tick. Not the values, and not the pane sizes (those change without rebuilding, so no pane is reset).
 */
const signatureOf = (series: readonly SeriesOut[], tickSize: string, onMain: readonly string[]): string =>
  `${tickSize}#${series.map((s) => `${s.key}|${s.pane}|${s.style}|${s.color}`).join(';')}#${onMain.join(',')}`;

/** The main pane's share against an indicator pane of size 1, and the strip a collapsed or minimised pane keeps. */
const MAIN_FACTOR = 3;
const STRIP_FACTOR = 0.08;
const MAXIMISED_FACTOR = 12;

/** Each pane's stretch factor for a layout: the main pane first, then the indicator panes top to bottom. */
function paneFactors(groups: readonly string[], layout: PaneLayout): number[] {
  const max = layout.maximised !== null && groups.includes(layout.maximised) ? layout.maximised : null;
  return [
    max ? STRIP_FACTOR : MAIN_FACTOR,
    ...groups.map((g) =>
      max ? (g === max ? MAXIMISED_FACTOR : STRIP_FACTOR) : layout.collapsed.includes(g) ? STRIP_FACTOR : (layout.sizes[g] ?? 1),
    ),
  ];
}

/** Applies a layout's sizes to the panes drawn, and writes what it applied on the host for the page and its journeys. */
function applyLayout(drawn: Drawn, layout: PaneLayout): void {
  const { host, paneGroups } = drawn;
  if (drawn.panes === 0) return;
  const factors = paneFactors(paneGroups, layout);
  host.chart.panes().forEach((p, n) => p.setStretchFactor(factors[n] ?? 1));
  host.element.dataset.studyPaneLayout = JSON.stringify(
    paneGroups.map((study, n) => ({
      pane: n + 1,
      study,
      collapsed: layout.collapsed.includes(study),
      maximised: layout.maximised === study,
      size: layout.sizes[study] ?? 1,
    })),
  );
}

/** The points a series draws: a gap is a point with no value; a histogram bar takes its tone's colour. */
function dataOf(box: Element, s: SeriesOut): Array<{ time: number; value?: number; color?: string }> {
  return s.points.map((p) => {
    if (p.value === null) return { time: p.time };
    if (s.style === 'histogram') {
      const tone = p.tone === 'down' ? 'down' : 'up';
      return { time: p.time, value: p.value, color: colorOf(box, `vol-${tone}`) || colorOf(box, tone) || undefined };
    }
    return { time: p.time, value: p.value };
  });
}

type StudyMarks = ReturnType<typeof studySeriesLook>;

/** The chart's element with the pane heights a check reads on demand. */
type PaneHeightsReadback = HTMLElement & { readPaneHeights?: () => number[] };

function build(host: ChartHost, series: readonly SeriesOut[], tickSize: string, layout: PaneLayout, marks: StudyMarks): Drawn {
  const { lib, chart } = host;
  const apis: ChartSeries[] = [];
  const paneOf: number[] = [];
  const paneOfGroup = new Map<string, number>();
  const paneGroups: string[] = [];
  let panes = 0;
  for (const s of series) {
    let pane = 0;
    // A sub-pane study moved to the main pane draws over the price, on a scale of its own.
    const onMain = s.pane === 'sub' && layout.onMain.includes(groupOf(s));
    if (s.pane === 'sub' && !onMain) {
      const group = groupOf(s);
      const known = paneOfGroup.get(group);
      if (known !== undefined) pane = known;
      else {
        panes += 1;
        pane = panes;
        paneOfGroup.set(group, pane);
        paneGroups.push(group);
      }
    }
    const definition = s.style === 'histogram' ? lib.HistogramSeries : lib.LineSeries;
    const api = chart.addSeries(
      definition,
      {
        color: colorOf(host.element, s.color) || undefined,
        lineWidth: 1,
        ...marks,
        priceFormat: priceFormat(tickSize),
        ...(onMain ? { priceScaleId: `study-${groupOf(s)}` } : {}),
      },
      pane,
    );
    api.setData(dataOf(host.element, s));
    apis.push(api);
    paneOf.push(pane);
  }
  // What the library draws for each study series (its type, colour and pane), read back from the series itself, for the
  // page and its journeys: a check on these is a check on the drawing, not on the study's settings.
  host.element.dataset.studySeries = JSON.stringify(
    apis.map((api, n) => ({
      key: series[n]!.key,
      pane: paneOf[n],
      type: api.seriesType(),
      // A token that does not resolve was drawn in the library's default colour: recorded as '', not as that colour.
      color: colorOf(host.element, series[n]!.color) ? ((api.options() as { color?: string }).color ?? '') : '',
    })),
  );
  const drawn: Drawn = { host, signature: signatureOf(series, tickSize, layout.onMain), apis, marks, panes, paneGroups };
  if (panes > 0) {
    // The number of indicator panes under the main pane, for the page and its journeys.
    host.element.dataset.studyPanes = String(panes);
    applyLayout(drawn, layout);
  }
  return drawn;
}

function keepingCandlesInView<T>(host: ChartHost, redraw: () => T): T {
  const scale = host.chart.timeScale();
  const range = scale.getVisibleLogicalRange();
  const drawn = redraw();
  if (range) scale.setVisibleLogicalRange(range);
  return drawn;
}

function teardown(drawn: Drawn): void {
  const { host, apis, panes } = drawn;
  const { chart } = host;
  delete host.element.dataset.studyPanes;
  delete host.element.dataset.studySeries;
  delete host.element.dataset.studyPaneLayout;
  for (const api of apis) {
    try {
      chart.removeSeries(api);
    } catch {
      /* The chart was replaced or is gone: nothing left to remove. */
    }
  }
  for (let p = panes; p >= 1; p -= 1) {
    try {
      chart.removePane(p);
    } catch {
      /* The pane is already gone. */
    }
  }
}

/**
 * Draws the series, laid out as `layout` says. `onResize` receives each indicator pane's size after the person drags a
 * pane border on the chart (against the main pane, so a size of 1 is the default share).
 */
export function useStudyDraw(
  host: ChartHost | null,
  series: readonly SeriesOut[],
  tickSize: string,
  layout: PaneLayout = NO_PANES,
  onResize?: (sizes: Record<string, number>) => void,
): void {
  // The latest layout, for a rebuild; a change of sizes alone is applied below, without touching the data.
  const latest = useRef(layout);
  latest.current = layout;
  const onMainKey = layout.onMain.join(',');
  const look = useContext(ChartLookContext);
  const scene = useMemo(() => ({ series, tickSize, onMainKey, look }), [series, tickSize, onMainKey, look]);
  const drawn = useChartPart<ChartHost, Drawn>(host, scene, {
    draw: (now, current) => {
      if (!now || series.length === 0) {
        if (current) {
          if (now && current.host === now) keepingCandlesInView(now, () => teardown(current));
          else teardown(current);
        }
        return null;
      }
      const marks = studySeriesLook(look);
      if (current && current.host === now && current.signature === signatureOf(series, tickSize, latest.current.onMain)) {
        // The same layout: the values go into the series already drawn, and no pane is removed.
        series.forEach((s, n) => current.apis[n]?.setData(dataOf(now.element, s)));
        if (current.marks.priceLineVisible !== marks.priceLineVisible || current.marks.lastValueVisible !== marks.lastValueVisible) {
          current.apis.forEach((api) => api.applyOptions(marks));
          current.marks = marks;
        }
        return current;
      }
      return keepingCandlesInView(now, () => {
        if (current) teardown(current);
        return build(now, series, tickSize, latest.current, marks);
      });
    },
    // Leaving the page removes what was drawn.
    erase: teardown,
  });
  // Sizes, collapse and maximise: only the stretch factors change.
  useWhenSet(layout, (now) => {
    if (drawn.current) applyLayout(drawn.current, now);
  });
  // Each pane's height in pixels as the library lays it out, read on demand by the page and its journeys (as the drawings
  // layer's readDrawnLines is).
  useChartPart<ChartHost, PaneHeightsReadback>(host, null, {
    draw: (now, before) => {
      if (before) delete before.readPaneHeights;
      if (!now) return null;
      const element = now.element as PaneHeightsReadback;
      element.readPaneHeights = () => now.chart.panes().map((p) => p.getHeight());
      return element;
    },
    erase: (element) => {
      delete element.readPaneHeights;
    },
  });
  // A border the person dragged: the library changed the stretch factors itself; they are read back as sizes and kept.
  // The drag starts on the chart and may end anywhere on the page.
  usePointerFollow<ChartHost['chart'], null>(host?.element, host?.chart, {
    session: () => null,
    onDown: (_event, press) => press.follow(),
    onMove: () => undefined,
    onUp: (_event, press) => {
      press.unfollow();
      const current = drawn.current;
      const now = latest.current;
      if (!host || !current || current.panes === 0 || !onResize) return;
      // Only a plain layout is resized by dragging: a maximised or collapsed pane keeps its strip, and a border next to a
      // strip would move the strip's share into its neighbour.
      if (current.paneGroups.some((g) => g === now.maximised || now.collapsed.includes(g))) return;
      const factors = host.chart.panes().map((p) => p.getStretchFactor());
      const main = factors[0];
      if (!main || current.paneGroups.length !== factors.length - 1) return;
      const applied = paneFactors(current.paneGroups, now);
      if (!factors.some((f, n) => Math.abs(f / main - applied[n]! / applied[0]!) > 0.01)) return;
      onResize(Object.fromEntries(current.paneGroups.map((g, n) => [g, (factors[n + 1]! / main) * MAIN_FACTOR])));
    },
    // A cancelled press is still followed: the next release reads the panes, as one on the page would.
    onCancel: () => undefined,
    onAnyUp: () => undefined,
    onAnyCancel: () => undefined,
    onStop: () => undefined,
  });
}
