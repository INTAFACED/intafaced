import { FEATURESETS } from '../../charts/featureset';

/** The perp desk's chart parts: the workbench's studies, drawings and templates, on candles (charts-desk-embed-feed-ops-018). */
export const PERP_DESK = FEATURESETS['perp-desk'];
export type DeskChartMenu = 'drawings' | 'studies' | 'compare';
/** Each menu's width, as `redesign/chart-menus.css` draws it. */
export const MENU_WIDTH_REM: Record<DeskChartMenu, number> = { drawings: 12.428571429, studies: 25.142857143, compare: 25.142857143 };
