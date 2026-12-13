import { DESK_CHART_MODES } from '@intafaced/contracts/desk-settings-preferences';
import { CHART_STYLES, type ChartStyle } from './chart-style';
import type { StudyKind } from './studies/catalogue';

export interface ChartFeatureset {
  readonly styles: readonly ChartStyle[];
  readonly studies: boolean;
  readonly drawings: boolean;
  readonly templates: boolean;
  readonly studiesLeftOut?: readonly StudyKind[];
}

const NO_VENUE_DATA: readonly StudyKind[] = ['open-interest', 'on-chain', 'volume-delta', 'volume-profile'];

const CHART_DESKS = ['workbench', 'spot-desk', 'perp-desk'] as const;
export type ChartDesk = (typeof CHART_DESKS)[number];

export const FEATURESETS: Readonly<Record<ChartDesk, ChartFeatureset>> = {
  workbench: { styles: CHART_STYLES, studies: true, drawings: true, templates: true },
  'spot-desk': { styles: ['candles', 'line'], studies: false, drawings: false, templates: false },
  'perp-desk': {
    styles: DESK_CHART_MODES,
    studies: true,
    drawings: true,
    templates: true,
    studiesLeftOut: NO_VENUE_DATA,
  },
};

export function describeFeatureset(set: ChartFeatureset): string {
  const on = (value: boolean) => (value ? 'on' : 'off');
  return `styles=${set.styles.join(',')} studies=${on(set.studies)} drawings=${on(set.drawings)} templates=${on(set.templates)}`;
}

export const styleOnDesk = (set: ChartFeatureset, wanted: ChartStyle, current: ChartStyle): ChartStyle =>
  set.styles.includes(wanted) ? wanted : current;
