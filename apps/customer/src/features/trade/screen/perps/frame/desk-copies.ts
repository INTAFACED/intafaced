import { useRef, useState } from 'react';
import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { DESK_CHART_PANELS_MAX, type DeskChartPanel } from '@intafaced/contracts/desk-settings-preferences';
import { newChartId } from '../desk-chart-record';
import { keptSettings, useDeskSettingsRecord, type DeskSettingsValue } from '../desk-settings';
import { deviceChartSettings } from '../PerpsChart';
import type { PerpLayouts } from '../layouts';

type CopyProblem = 'Copy failed' | 'Copy changed' | 'Copy storage full' | 'Layout limit' | 'Panel limit';

export function copyCharts(source: DeskWorkspaceV2, settings: DeskSettingsValue, now: number, only?: string) {
  const saved = settings.chart?.panels ?? {};
  const records: Record<string, DeskChartPanel> = {};
  const panels = source.panels.map((panel) => {
    if (panel.type !== 'chart' || (only && panel.id !== only)) return panel;
    const { chartId, ...view } = panel.settings;
    const next: DeskPanel['settings'] = view.interval === undefined ? { ...deviceChartSettings(panel.id), ...view } : view;
    if (typeof chartId === 'string' && Object.hasOwn(saved, chartId)) {
      let id = newChartId(panel.id, now);
      while (Object.hasOwn(saved, id) || Object.hasOwn(records, id)) id = newChartId(panel.id, ++now);
      records[id] = saved[chartId]!;
      next.chartId = id;
    }
    return { ...panel, settings: next };
  });
  return { desk: { ...source, panels }, records };
}

export function useDeskCopies(state: PerpLayouts, path: string, layer: React.RefObject<HTMLDivElement | null>) {
  const { record, change } = useDeskSettingsRecord();
  const [problem, setProblem] = useState<CopyProblem | null>(null);
  const busy = useRef(false);
  const latest = useRef({ state, path });
  latest.current = { state, path };

  async function copy(source: DeskWorkspaceV2, accept: (desk: DeskWorkspaceV2) => void, only?: string) {
    if (busy.current) return;
    setProblem(null);
    if (record.status === 'loading' || record.status === 'failed') return setProblem('Copy failed');
    const value = keptSettings(record);
    const { desk, records } = copyCharts(source, value, Date.now(), only);
    const ids = Object.keys(records);
    if (ids.length) {
      if (Object.keys(value.chart?.panels ?? {}).length + ids.length > DESK_CHART_PANELS_MAX) return setProblem('Copy storage full');
      busy.current = true;
      try {
        const result = await change((current) => {
          const existing = current.chart?.panels ?? {};
          if (ids.some((id) => Object.hasOwn(existing, id)) || Object.keys(existing).length + ids.length > DESK_CHART_PANELS_MAX)
            throw new Error('Chart storage changed during copy');
          return { ...current, chart: { ...current.chart, panels: { ...existing, ...records } } };
        });
        if (!result.ok) return setProblem('Copy failed');
      } catch {
        return setProblem('Copy failed');
      } finally {
        busy.current = false;
      }
      if (!layer.current || latest.current.state !== state || latest.current.path !== path) return setProblem('Copy changed');
    }
    accept(desk);
  }
  return { copy, problem, setProblem };
}
