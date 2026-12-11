import { useEffect, useRef, type RefObject } from 'react';

export function useRestart(values: readonly unknown[]): number {
  const held = useRef<{ values: readonly unknown[]; generation: number } | null>(null);
  const previous = held.current;
  if (!previous || previous.values.length !== values.length || values.some((value, index) => !Object.is(value, previous.values[index])))
    held.current = { values, generation: (previous?.generation ?? 0) + 1 };
  return held.current!.generation;
}

export interface ChartSession<C> {
  chart: C | null;
  closed: boolean;
}

export interface ChartBinding<E, C extends { remove(): void }> {
  load: () => Promise<unknown>;
  engine: () => E | undefined;
  ready: () => boolean;
  admit: () => boolean;
  build: (engine: E, element: HTMLElement, session: ChartSession<C>) => void;
  teardown: (chart: C | null) => void;
  restyle: () => void;
}

export function useChartBinding<E, C extends { remove(): void }>(
  host: RefObject<HTMLElement | null>,
  binding: ChartBinding<E, C>,
  restart: number,
  style: number,
): void {
  const latest = useRef(binding);
  latest.current = binding;
  useEffect(() => {
    const started = latest.current;
    if (!host.current || !started.ready()) return;
    const session: ChartSession<C> = { chart: null, closed: false };
    void started.load().then(() => {
      const engine = started.engine();
      if (session.closed || !started.admit() || !host.current || !engine) return;
      started.build(engine, host.current, session);
    });
    return () => {
      session.closed = true;
      started.teardown(session.chart);
      session.chart?.remove();
    };
  }, [host, restart]);
  useEffect(() => {
    latest.current.restyle();
  }, [style]);
}

export interface PriceLineSeries {
  createPriceLine(options: Record<string, unknown>): unknown;
  removePriceLine(line: unknown): void;
}

export function useSeriesPriceLines(
  series: RefObject<PriceLineSeries | null>,
  held: RefObject<unknown[]>,
  draw: () => Record<string, unknown>[],
  restart: number,
): void {
  const latest = useRef(draw);
  latest.current = draw;
  useEffect(() => {
    const target = series.current;
    if (!target) return;
    held.current.forEach((line) => target.removePriceLine(line));
    held.current = [];
    for (const options of latest.current()) held.current.push(target.createPriceLine(options));
  }, [series, held, restart]);
}
