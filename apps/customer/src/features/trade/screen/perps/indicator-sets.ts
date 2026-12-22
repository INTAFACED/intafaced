import {
  EMPTY_DOC,
  EMPTY_STORE,
  findTemplate,
  isStudyStore,
  planTemplate,
  saveTemplate,
  FEATURESETS,
  type ChartTemplate,
  type ChartTemplatesValue,
  type StudyStore,
} from '../../../charts';
import { deskStudies, studiesOf, withStudies, type ChartPlace } from './desk-chart-record';
import type { DeskSettingsValue } from './desk-settings';

export type IndicatorSet = ChartTemplate;

type Listed = { studies: ReadonlyArray<{ kind: string; inputs: Record<string, string>; color: string; hiddenOn: readonly string[] }> };
const INDICATORS_ONLY = { ...FEATURESETS['perp-desk'], drawings: false };

const listed = ({ studies }: Listed): string =>
  JSON.stringify(
    studies.map(({ kind, inputs, color, hiddenOn }) => [
      kind,
      Object.entries(inputs).sort(([a], [b]) => a.localeCompare(b)),
      color,
      [...hiddenOn].sort(),
    ]),
  );

export const sameIndicators = (a: Listed, b: Listed): boolean => listed(a) === listed(b);

export function indicatorsOf(set: IndicatorSet, now: StudyStore): StudyStore | null {
  const plan = planTemplate(set, { features: INDICATORS_ONLY, studies: now, symbol: '', drawings: EMPTY_DOC, drawingCap: null });
  return 'refused' in plan ? null : deskStudies(plan.studies);
}

export function withSet(value: ChartTemplatesValue, name: string, studies: StudyStore, now: Date): ChartTemplatesValue {
  const was = findTemplate(value, name);
  const next = saveTemplate(value, { name, studies, style: 'candles', scheme: 'standard' }, now);
  if (!was) return next;
  const { style, scheme, drawings } = was;
  return {
    templates: next.templates.map((one) => (one.id === was.id ? { ...one, style, scheme, ...(drawings ? { drawings } : {}) } : one)),
  };
}

export const withSetName = (value: ChartTemplatesValue, id: string, name: string): ChartTemplatesValue => ({
  templates: value.templates.map((one) => (one.id === id ? { ...one, name: name.trim() } : one)),
});

export const withoutSet = (value: ChartTemplatesValue, id: string): ChartTemplatesValue => ({
  templates: value.templates.filter((one) => one.id !== id),
});

export function withSetBack(value: ChartTemplatesValue, set: IndicatorSet, at: number): ChartTemplatesValue {
  return findTemplate(value, set.name) ? value : { templates: value.templates.toSpliced(at, 0, set) };
}

export function withStart(
  value: DeskSettingsValue,
  start: StudyStore | null,
  device: StudyStore,
  chart: ChartPlace | undefined,
): DeskSettingsValue {
  const pinned = chart ? withStudies(value, studiesOf(value, device, chart.id), chart) : value;
  return withStudies(pinned, start && isStudyStore(start) ? start : deskStudies(EMPTY_STORE));
}
