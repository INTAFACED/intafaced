/**
 * Chart UI options per desk (charts-desk-embed-feed-ops-018, J-charts-desk-07 #6): a typed map of which chart parts are on,
 * set by the route's own screen, never read from a remote list. The chart workbench (`/charts/:symbol`) is the full
 * chart; the spot desk's chart panel (`/trade/spot/:pair`) is the compact one beside the order ticket; the perp desk's
 * chart panel (`/trade/perps`) draws the workbench's indicators, comparisons and drawings from its toolbar, on its own four chart types.
 *
 * A template applied on a desk gives only the parts that desk turns on: a style the desk does not draw keeps the desk's
 * own style, and studies are applied only where the desk draws studies.
 */
import { DESK_CHART_MODES } from '@intafaced/contracts/desk-settings-preferences';
import { CHART_STYLES, type ChartStyle } from './chart-style';
import type { StudyKind } from './studies/catalogue';

export interface ChartFeatureset {
  /** The styles the desk's style control offers and draws. */
  readonly styles: readonly ChartStyle[];
  /** Indicators: the dialog, the legend rows and their panes. */
  readonly studies: boolean;
  /** The drawing tools and the object tree. */
  readonly drawings: boolean;
  /** Save and apply chart templates. */
  readonly templates: boolean;
  /**
   * The indicators this desk does not offer, because its markets have no data they read: the dialog leaves them out, and
   * one already kept (from a template or another chart) is listed with the reason and draws nothing. Absent: none.
   */
  readonly studiesLeftOut?: readonly StudyKind[];
}

/**
 * The studies a venue market has no data for. We serve no open interest or on-chain series for one (both refuse there),
 * and the venue's public tape is only its newest prints (ten, under a minute of trading): never a whole bar, so Volume
 * delta and Volume profile have nothing to count, and the house exchange's tape lists no venue market.
 */
const NO_VENUE_DATA: readonly StudyKind[] = ['open-interest', 'on-chain', 'volume-delta', 'volume-profile'];

export const CHART_DESKS = ['workbench', 'spot-desk', 'perp-desk'] as const;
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

/** The parts a desk turns on, as one attribute value ("styles=candles,line studies=off …") a person or a test can read. */
export function describeFeatureset(set: ChartFeatureset): string {
  const on = (value: boolean) => (value ? 'on' : 'off');
  return `styles=${set.styles.join(',')} studies=${on(set.studies)} drawings=${on(set.drawings)} templates=${on(set.templates)}`;
}

/** The style a template gives this desk: the template's when the desk draws it, otherwise the desk keeps its own. */
export const styleOnDesk = (set: ChartFeatureset, wanted: ChartStyle, current: ChartStyle): ChartStyle =>
  set.styles.includes(wanted) ? wanted : current;
