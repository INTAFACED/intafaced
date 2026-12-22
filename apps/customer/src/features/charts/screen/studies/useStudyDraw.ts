import { useContext, useMemo, useRef } from 'react';
import { ChartLookContext, studySeriesLook } from '../chart-look';
import type { ChartHost, ChartSeries } from '../chart-host';
import { priceFormat } from '../../../trade';
import { colourVar } from './catalogue';
import type { SeriesOut } from './compute';
import { NO_PANES, type PaneLayout } from './model';
import { boxColours } from '../../../../shared/box-colours';
import { usePointerFollow } from '../../../../shared/chart-drawing';
import { useChartPart } from '../../../../shared/chart-part';
import { useWhenSet } from '../../../../shared/outside';

type Inks = (token: string) => string;

function inksOf(box: Element): Inks {
  const read = new Map<string, string>();
  const colour = boxColours(box);
  return (token) => {
    let ink = read.get(token);
    if (ink === undefined) {
      try {
        ink = colour(colourVar(token));
      } catch {
        ink = '';
      }
      read.set(token, ink);
    }
    return ink;
  };
}

const groupOf = (series: SeriesOut): string => series.key.split(':')[0]!;

interface Drawn {
  host: ChartHost;
  signature: string;
  apis: ChartSeries[];
  lines: Drawable[];
  marks: StudyMarks;
  panes: number;
  paneGroups: string[];
}

const signatureOf = (series: readonly SeriesOut[], tickSize: string, onMain: readonly string[]): string =>
  `${tickSize}#${series.map((s) => `${s.key}|${s.pane}|${s.style}|${s.color}`).join(';')}#${onMain.join(',')}`;

const MAIN_FACTOR = 3;
const STRIP_FACTOR = 0.08;
const MAXIMISED_FACTOR = 12;

function paneFactors(groups: readonly string[], layout: PaneLayout): number[] {
  const max = layout.maximised !== null && groups.includes(layout.maximised) ? layout.maximised : null;
  return [
    max ? STRIP_FACTOR : MAIN_FACTOR,
    ...groups.map((g) =>
      max ? (g === max ? MAXIMISED_FACTOR : STRIP_FACTOR) : layout.collapsed.includes(g) ? STRIP_FACTOR : (layout.sizes[g] ?? 1),
    ),
  ];
}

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

interface DrawnPoint {
  readonly time: number;
  readonly value?: number;
  readonly color?: string;
}

interface Drawable {
  readonly points: SeriesOut['points'];
  readonly style: SeriesOut['style'];
  readonly up: string;
  readonly down: string;
}

const GAP = 'transparent';

const drawable = (inks: Inks, { points, style }: SeriesOut): Drawable => ({
  points,
  style,
  up: style === 'histogram' ? inks('vol-up') || inks('up') : '',
  down: style === 'histogram' ? inks('vol-down') || inks('down') : '',
});

function drawnAt(line: Drawable, at: number): DrawnPoint {
  const { time, value, tone } = line.points[at]!;
  if (value === null) return { time };
  if (line.style === 'histogram') return { time, value, color: (tone === 'down' ? line.down : line.up) || undefined };
  const following = line.points[at + 1];
  return line.style === 'line' && following?.value === null ? { time, value, color: GAP } : { time, value };
}

function goesOnFrom(was: Drawable, now: Drawable): number | null {
  const last = was.points.length - 1;
  if (last < 0 || now.points.length <= last || was.up !== now.up || was.down !== now.down) return null;
  for (let at = 0; at < last; at += 1) if (was.points[at] !== now.points[at]) return null;
  if (was.points[last]!.time !== now.points[last]!.time) return null;
  const brokeOff = last > 0 && now.style === 'line' && (was.points[last]!.value === null) !== (now.points[last]!.value === null);
  return brokeOff ? null : last;
}

const NOTHING_NOW = { priceLineVisible: false, lastValueVisible: false };
const hasEnded = (line: Drawable): boolean => line.points.at(-1)?.value == null;
const marksOf = (marks: StudyMarks, line: Drawable): StudyMarks => (hasEnded(line) ? { ...marks, ...NOTHING_NOW } : marks);

function redraw(api: ChartSeries, was: Drawable | undefined, now: Drawable): void {
  const from = was ? goesOnFrom(was, now) : null;
  if (from === null) {
    api.setData(now.points.map((_, at) => drawnAt(now, at)));
    return;
  }
  const last = now.points.length - 1;
  if (from === last && was?.points[last] === now.points[last]) return;
  for (let at = from; at <= last; at += 1) api.update(drawnAt(now, at));
}

const DASHED = 2;
const DOTS = { lineVisible: false, pointMarkersVisible: true, pointMarkersRadius: 1.5 };

type StudyMarks = ReturnType<typeof studySeriesLook>;

type PaneHeightsReadback = HTMLElement & { readPaneHeights?: () => number[] };

function build(host: ChartHost, series: readonly SeriesOut[], tickSize: string, layout: PaneLayout, marks: StudyMarks): Drawn {
  const { lib, chart } = host;
  const inks = inksOf(host.element);
  const apis: ChartSeries[] = [];
  const lines: Drawable[] = [];
  const paneOf: number[] = [];
  const paneOfGroup = new Map<string, number>();
  const paneGroups: string[] = [];
  let panes = 0;
  for (const s of series) {
    let pane = 0;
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
    const line = drawable(inks, s);
    const definition = s.style === 'histogram' ? lib.HistogramSeries : lib.LineSeries;
    const api = chart.addSeries(
      definition,
      {
        color: inks(s.color) || undefined,
        lineWidth: 1,
        ...(s.dash ? { lineStyle: DASHED } : {}),
        ...(s.style === 'dots' ? DOTS : {}),
        ...marksOf(marks, line),
        priceFormat: priceFormat(tickSize),
        ...(onMain ? { priceScaleId: `study-${groupOf(s)}` } : {}),
      },
      pane,
    );
    redraw(api, undefined, line);
    apis.push(api);
    lines.push(line);
    paneOf.push(pane);
  }
  host.element.dataset.studySeries = JSON.stringify(
    apis.map((api, n) => ({
      key: series[n]!.key,
      pane: paneOf[n],
      type: api.seriesType(),
      color: inks(series[n]!.color) ? ((api.options() as { color?: string }).color ?? '') : '',
    })),
  );
  const drawn: Drawn = { host, signature: signatureOf(series, tickSize, layout.onMain), apis, lines, marks, panes, paneGroups };
  if (panes > 0) {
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
    } catch {}
  }
  for (let p = panes; p >= 1; p -= 1) {
    try {
      chart.removePane(p);
    } catch {}
  }
}

export function useStudyDraw(
  host: ChartHost | null,
  series: readonly SeriesOut[],
  tickSize: string,
  layout: PaneLayout = NO_PANES,
  onResize?: (sizes: Record<string, number>) => void,
): void {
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
        const inks = inksOf(now.element);
        const marked =
          current.marks.priceLineVisible !== marks.priceLineVisible || current.marks.lastValueVisible !== marks.lastValueVisible;
        series.forEach((s, n) => {
          const [api, was] = [current.apis[n]!, current.lines[n]!];
          const line = drawable(inks, s);
          redraw(api, was, line);
          if (marked || hasEnded(was) !== hasEnded(line)) api.applyOptions(marksOf(marks, line));
          current.lines[n] = line;
        });
        current.marks = marks;
        return current;
      }
      return keepingCandlesInView(now, () => {
        if (current) teardown(current);
        return build(now, series, tickSize, latest.current, marks);
      });
    },
    erase: teardown,
  });
  useWhenSet(layout, (now) => {
    if (drawn.current) applyLayout(drawn.current, now);
  });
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
  usePointerFollow<ChartHost['chart'], null>(host?.element, host?.chart, {
    session: () => null,
    onDown: (_event, press) => press.follow(),
    onMove: () => undefined,
    onUp: (_event, press) => {
      press.unfollow();
      const current = drawn.current;
      const now = latest.current;
      if (!host || !current || current.panes === 0 || !onResize) return;
      if (current.paneGroups.some((g) => g === now.maximised || now.collapsed.includes(g))) return;
      const factors = host.chart.panes().map((p) => p.getStretchFactor());
      const main = factors[0];
      if (!main || current.paneGroups.length !== factors.length - 1) return;
      const applied = paneFactors(current.paneGroups, now);
      if (!factors.some((f, n) => Math.abs(f / main - applied[n]! / applied[0]!) > 0.01)) return;
      onResize(Object.fromEntries(current.paneGroups.map((g, n) => [g, (factors[n + 1]! / main) * MAIN_FACTOR])));
    },
    onCancel: () => undefined,
    onAnyUp: () => undefined,
    onAnyCancel: () => undefined,
    onStop: () => undefined,
  });
}
