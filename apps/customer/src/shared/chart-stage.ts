import { useEffect, useRef, useState, type RefObject } from 'react';
import { boxColours } from './box-colours';

export interface LogicalRange {
  from: number;
  to: number;
}

export interface StageTimeScale {
  fitContent(): void;
  getVisibleLogicalRange(): LogicalRange | null;
  setVisibleLogicalRange(range: LogicalRange): void;
  subscribeVisibleLogicalRangeChange(handler: (range: LogicalRange | null) => void): void;
  unsubscribeVisibleLogicalRangeChange(handler: (range: LogicalRange | null) => void): void;
}

export interface StageSeries {
  setData(data: unknown[]): void;
  update(point: unknown): void;
  createPriceLine(options: Record<string, unknown>): unknown;
  removePriceLine(line: unknown): void;
}

export interface StageChart<S> {
  subscribeCrosshairMove(handler: (param: { time?: number }) => void): void;
  unsubscribeCrosshairMove(handler: (param: { time?: number }) => void): void;
  timeScale(): StageTimeScale;
  addSeries(definition: unknown, options?: Record<string, unknown>, pane?: number): S;
  removeSeries(series: S): void;
  applyOptions(options: Record<string, unknown>): void;
  remove(): void;
}

export const removeAfterItsPartsLetGo = (chart: { remove(): void }) => queueMicrotask(() => chart.remove());

export interface ChartStageSpec<L, C, S, H> {
  load: () => Promise<L | undefined>;
  create: (lib: L, element: HTMLElement) => C;
  onCrosshairMove: (param: { time?: number }) => void;
  onVisibleRangeChange: (range: LogicalRange | null) => void;
  series: (lib: L) => { definition: unknown; options: Record<string, unknown> };
  seriesKey: string;
  host: (lib: L, chart: C, series: S, element: HTMLElement) => H;
  onHost?: (host: H | null) => void;
}

export interface ChartStage<L, C, S, H> {
  lib: RefObject<L | null>;
  chart: RefObject<C | null>;
  main: RefObject<S | null>;
  ready: boolean;
  host: H | null;
}

export function useChartStage<L, C extends StageChart<S>, S, H>(
  element: RefObject<HTMLElement | null>,
  spec: ChartStageSpec<L, C, S, H>,
): ChartStage<L, C, S, H> {
  const latest = useRef(spec);
  latest.current = spec;
  const lib = useRef<L | null>(null);
  const chart = useRef<C | null>(null);
  const main = useRef<S | null>(null);
  const [ready, setReady] = useState(false);
  const [host, setHost] = useState<H | null>(null);

  useEffect(() => {
    let closed = false;
    let api: C | null = null;
    const onMove = (param: { time?: number }) => latest.current.onCrosshairMove(param);
    const onRange = (range: LogicalRange | null) => latest.current.onVisibleRangeChange(range);
    void latest.current.load().then((engine) => {
      if (closed || !element.current || !engine) return;
      api = latest.current.create(engine, element.current);
      lib.current = engine;
      chart.current = api;
      api.subscribeCrosshairMove(onMove);
      api.timeScale().subscribeVisibleLogicalRangeChange(onRange);
      setReady(true);
    });
    return () => {
      closed = true;
      if (api) {
        api.unsubscribeCrosshairMove(onMove);
        api.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
        removeAfterItsPartsLetGo(api);
      }
      chart.current = null;
      lib.current = null;
      main.current = null;
      setHost(null);
    };
  }, [element]);

  const { seriesKey } = spec;
  useEffect(() => {
    const engine = lib.current;
    const api = chart.current;
    if (!ready || !engine || !api || !element.current) return;
    const made = latest.current.series(engine);
    if (main.current) api.removeSeries(main.current);
    const series = api.addSeries(made.definition, made.options, 0);
    main.current = series;
    setHost(latest.current.host(engine, api, series, element.current));
  }, [ready, seriesKey, element]);

  useEffect(() => {
    latest.current.onHost?.(host);
  }, [host]);
  useEffect(() => () => latest.current.onHost?.(null), []);

  return { lib, chart, main, ready, host };
}

export function useChartOptionsInPlace(
  chart: RefObject<{ applyOptions(options: Record<string, unknown>): void } | null>,
  ready: boolean,
  options: Record<string, unknown> | (() => Record<string, unknown>),
  key: string,
): void {
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    const api = chart.current;
    if (!ready || !api) return;
    const made = latest.current;
    api.applyOptions(typeof made === 'function' ? made() : made);
  }, [chart, ready, key]);
}

export interface SeriesLineSpec {
  price: number;
  token: string;
  lineWidth: number;
  lineStyle: number;
  title: string;
}

export function useMainSeriesLines<S extends StageSeries>(
  main: RefObject<S | null>,
  host: { element: Element } | null,
  lines: readonly SeriesLineSpec[],
  key: string,
  onDrawn?: (drawn: unknown[]) => void,
): void {
  const latest = useRef({ lines, onDrawn });
  latest.current = { lines, onDrawn };
  const drawn = useRef<{ series: S; lines: unknown[] } | null>(null);
  useEffect(() => {
    const series = main.current;
    if (!series) return;
    if (drawn.current && drawn.current.series === series) for (const line of drawn.current.lines) series.removePriceLine(line);
    const colour = boxColours(host?.element);
    const made = latest.current.lines.map((line) =>
      series.createPriceLine({
        price: line.price,
        color: colour(line.token),
        lineWidth: line.lineWidth,
        lineStyle: line.lineStyle,
        axisLabelVisible: true,
        title: line.title,
      }),
    );
    drawn.current = { series, lines: made };
    latest.current.onDrawn?.(made);
  }, [main, host, key]);
}

type BarsPlan = { kind: 'reset' } | { kind: 'update'; from: number };

export interface MainSeriesBars<B, S, R> {
  key: string;
  fitKey: string;
  plan: (before: readonly B[] | null, bars: readonly B[]) => BarsPlan;
  points: () => { points: unknown[]; report: R };
  onFit?: () => void;
  onDrawn?: (series: S, report: R) => void;
}

export function useMainSeriesBars<B extends { t: number }, S extends StageSeries, R>(
  chart: RefObject<{ timeScale(): StageTimeScale } | null>,
  main: RefObject<S | null>,
  host: unknown,
  bars: readonly B[],
  spec: MainSeriesBars<B, S, R>,
): void {
  const latest = useRef(spec);
  latest.current = spec;
  const shown = useRef<{ series: S; bars: readonly B[] } | null>(null);
  const fittedFor = useRef<string | null>(null);
  const { key } = spec;
  useEffect(() => {
    const series = main.current;
    const api = chart.current;
    if (!series || !api || bars.length === 0) return;
    const now = latest.current;
    const before = shown.current && shown.current.series === series ? shown.current.bars : null;
    const plan = now.plan(before, bars);
    const { points, report } = now.points();
    if (plan.kind === 'reset') {
      series.setData(points);
      if (fittedFor.current !== now.fitKey) {
        api.timeScale().fitContent();
        fittedFor.current = now.fitKey;
        now.onFit?.();
      }
    } else {
      for (const point of points.slice(plan.from)) series.update(point);
    }
    shown.current = { series, bars };
    now.onDrawn?.(series, report);
  }, [chart, main, host, bars, key]);
}

const CENTRE_WIDTH_DEFAULT = 120;
const CENTRE_WIDTH_MIN = 20;

export function useCentredBar(
  chart: RefObject<{ timeScale(): StageTimeScale } | null>,
  focus: { index: number; nonce: number } | null | undefined,
  numberOf: (index: number) => number,
): void {
  const latest = useRef(numberOf);
  latest.current = numberOf;
  useEffect(() => {
    const api = chart.current;
    if (!focus || !api) return;
    const at = latest.current(focus.index);
    const range = api.timeScale().getVisibleLogicalRange();
    const width = range ? Math.max(CENTRE_WIDTH_MIN, range.to - range.from) : CENTRE_WIDTH_DEFAULT;
    api.timeScale().setVisibleLogicalRange({ from: at - width / 2, to: at + width / 2 });
  }, [chart, focus]);
}
