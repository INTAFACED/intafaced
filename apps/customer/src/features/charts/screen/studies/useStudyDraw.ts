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

function colorOf(box: Element, token: string): string {
  try {
    return boxColours(box)(colourVar(token));
  } catch {
    return '';
  }
}

const groupOf = (series: SeriesOut): string => series.key.split(':')[0]!;

interface Drawn {
  host: ChartHost;
  signature: string;
  apis: ChartSeries[];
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
  host.element.dataset.studySeries = JSON.stringify(
    apis.map((api, n) => ({
      key: series[n]!.key,
      pane: paneOf[n],
      type: api.seriesType(),
      color: colorOf(host.element, series[n]!.color) ? ((api.options() as { color?: string }).color ?? '') : '',
    })),
  );
  const drawn: Drawn = { host, signature: signatureOf(series, tickSize, layout.onMain), apis, marks, panes, paneGroups };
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
    } catch {
    }
  }
  for (let p = panes; p >= 1; p -= 1) {
    try {
      chart.removePane(p);
    } catch {
    }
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
