import { z } from 'zod';
import {
  CHART_TEMPLATES_NAMESPACE,
  CHART_TEMPLATE_NAME_MAX,
  chartTemplatesPreferenceSchema,
  chartTemplatesRequestId,
  EMPTY_CHART_TEMPLATES,
  type ChartTemplate,
  type ChartTemplatesValue,
} from '@intafaced/contracts/chart-templates-preferences';
import { useAccountRecord } from '../../preferences';
import { FRESH_STORE, currentKeys, isStudyStore, type StudyStore } from './studies/model';
import { isChartStyle, isColourScheme, type ChartStyle, type ColourScheme } from './chart-style';
import { parseDoc, type DrawingDoc, type DrawingLimits } from './drawings/model';
import type { ChartFeatureset } from './featureset';

export type { ChartTemplate, ChartTemplatesValue };
export { CHART_TEMPLATE_NAME_MAX };

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
export const findTemplate = (value: ChartTemplatesValue, name: string) => value.templates.find((one) => sameName(one.name, name));

function templateId(name: string, now: Date): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `${slug || 'template'}-${now.getTime().toString(36)}`;
}

export function saveTemplate(
  value: ChartTemplatesValue,
  input: { name: string; studies: StudyStore; style: ChartStyle; scheme: ColourScheme; drawings?: { symbol: string; doc: DrawingDoc } },
  now: Date,
): ChartTemplatesValue {
  const name = input.name.trim();
  const existing = findTemplate(value, name);
  const template: ChartTemplate = {
    id: existing?.id ?? templateId(name, now),
    name,
    studies: input.studies.studies.map((study) => ({ ...study, inputs: { ...study.inputs }, hiddenOn: [...study.hiddenOn] })),
    ...(input.studies.panes ? { panes: input.studies.panes } : {}),
    legendAlways: input.studies.legendAlways,
    style: input.style,
    scheme: input.scheme,
    ...(input.drawings && input.drawings.doc.drawings.length > 0
      ? {
          drawings: {
            symbol: input.drawings.symbol,
            items: input.drawings.doc.drawings.map(({ groupId: _group, ...drawing }) => ({
              ...drawing,
              points: drawing.points.map((p) => ({ ...p })),
            })),
          },
        }
      : {}),
    savedAt: now.toISOString(),
  };
  const templates = existing ? value.templates.map((one) => (one.id === existing.id ? template : one)) : [...value.templates, template];
  return { templates };
}

function studiesFrom(template: ChartTemplate, current: StudyStore): StudyStore | null {
  const next: StudyStore = {
    studies: template.studies.map((study) => ({ ...study, inputs: { ...study.inputs }, hiddenOn: [...study.hiddenOn] })),
    remembered: current.remembered,
    legendAlways: template.legendAlways,
    ...(template.panes ? { panes: template.panes } : {}),
  } as StudyStore;
  return isStudyStore(next) ? next : null;
}

function drawingsFrom(
  template: ChartTemplate,
  symbol: string,
  current: DrawingDoc,
): { placed: number; doc: DrawingDoc } | { keptFor: string; count: number } | null {
  const kept = template.drawings;
  if (!kept || kept.items.length === 0) return { placed: 0, doc: current };
  if (kept.symbol !== symbol) return { keptFor: kept.symbol, count: kept.items.length };
  const have = new Set(current.drawings.map((drawing) => drawing.id));
  const adding = kept.items.filter((item) => !have.has(item.id));
  const doc = parseDoc({ ...current, drawings: [...current.drawings, ...adding] });
  if (!doc || doc.drawings.length !== current.drawings.length + adding.length) return null;
  return { placed: adding.length, doc };
}

export const awaitsDrawingCap = (template: ChartTemplate, symbol: string, limits: DrawingLimits): boolean =>
  limits.drawingWhy === 'loading' && template.drawings?.symbol === symbol && template.drawings.items.length > 0;

const styleFrom = (template: ChartTemplate): { mode: ChartStyle; scheme: ColourScheme } | null =>
  isChartStyle(template.style) && isColourScheme(template.scheme) ? { mode: template.style, scheme: template.scheme } : null;

export function readStudies(key: string): StudyStore {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? 'null');
    return isStudyStore(stored) ? currentKeys(stored) : FRESH_STORE;
  } catch {
    return FRESH_STORE;
  }
}

export type TemplateRefusal = 'Not drawable' | 'Drawings over cap' | 'Drawing cap unset';

export function planTemplate(
  template: ChartTemplate,
  chart: { features: ChartFeatureset; studies: StudyStore; symbol: string; drawings: DrawingDoc; drawingCap: number | null },
):
  | { refused: TemplateRefusal }
  | {
      studies: StudyStore;
      style: { mode: ChartStyle; scheme: ColourScheme };
      placing: { placed: number; doc: DrawingDoc } | null;
      keptFor: string | null;
      kept: number;
      count: number;
    } {
  const studies = studiesFrom(template, chart.studies);
  const style = styleFrom(template);
  const drawings = chart.features.drawings ? drawingsFrom(template, chart.symbol, chart.drawings) : null;
  if (!studies || !style || (chart.features.drawings && !drawings)) return { refused: 'Not drawable' };
  const placing = drawings && 'doc' in drawings && drawings.placed > 0 ? drawings : null;
  if (placing && chart.drawingCap === null) return { refused: 'Drawing cap unset' };
  if (placing && chart.drawingCap !== null && placing.doc.drawings.length > chart.drawingCap) return { refused: 'Drawings over cap' };
  return {
    studies,
    style,
    placing,
    keptFor: drawings && 'keptFor' in drawings ? drawings.keptFor : null,
    kept: drawings && 'keptFor' in drawings ? drawings.count : 0,
    count: chart.features.studies ? studies.studies.length : 0,
  };
}

const storedSchema = chartTemplatesPreferenceSchema.extend({ outcome: z.literal('stored') });

export function useChartTemplates() {
  return useAccountRecord<ChartTemplatesValue>({
    namespace: CHART_TEMPLATES_NAMESPACE,
    schema: chartTemplatesPreferenceSchema,
    stored: storedSchema,
    empty: EMPTY_CHART_TEMPLATES,
    requestId: chartTemplatesRequestId,
  });
}
