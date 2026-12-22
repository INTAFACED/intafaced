import type { DeskPerpPresetId, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import type { Plan } from '../../summit/desk-plan';
import { drawable, withSettings } from '../layouts';
import { withIcon, type LayoutIcon } from '../layouts-book-merge';

const LADDER_GROWS = 2;
const CHART_KEEPS = 6;
const SWING_INTERVALS = ['1h', '4h', '1d', '1w'] as const;

function withWiderLadder(desk: DeskWorkspaceV2): DeskWorkspaceV2 {
  const chart = desk.panels.find((panel) => panel.id === 'chart');
  const ladder = desk.panels.find((panel) => panel.type === 'depth');
  if (!chart || !ladder || ladder.grid.x !== chart.grid.x + chart.grid.w) return desk;
  const by = Math.min(LADDER_GROWS, chart.grid.w - CHART_KEEPS);
  if (by <= 0) return desk;
  const column = desk.panels.filter((panel) => panel.grid.x === ladder.grid.x && panel.grid.y < chart.grid.y + chart.grid.h);
  const wider = {
    ...desk,
    panels: desk.panels.map((panel) => {
      if (panel === chart) return { ...panel, grid: { ...panel.grid, w: panel.grid.w - by } };
      return column.includes(panel) ? { ...panel, grid: { ...panel.grid, x: panel.grid.x - by, w: panel.grid.w + by } } : panel;
    }),
  };
  return drawable(wider) ? wider : desk;
}

const scalping = (desk: DeskWorkspaceV2) => withIcon(withSettings(withWiderLadder(desk), 'chart', { interval: '1m' }), 'zap');

const swing = (desk: DeskWorkspaceV2) =>
  withIcon(
    SWING_INTERVALS.reduce((next, interval, at) => withSettings(next, at === 0 ? 'chart' : `chart-${at + 1}`, { interval }), desk),
    'clock',
  );

interface PlanTemplate {
  id: string;
  plan: Plan;
  title: 'Summit' | 'Linked charts' | 'Summit timeframes' | 'Scalping' | 'Swing trading';
  purpose: 'Summit for' | 'Linked for' | 'Timeframes for' | 'Scalping for' | 'Swing trading for';
  icon: LayoutIcon;
  tune?: (desk: DeskWorkspaceV2) => DeskWorkspaceV2;
}

export const PLAN_TEMPLATES: readonly PlanTemplate[] = [
  { id: 'summit', plan: 'trade', title: 'Summit', purpose: 'Summit for', icon: 'layout' },
  { id: 'scalping', plan: 'trade', title: 'Scalping', purpose: 'Scalping for', icon: 'zap', tune: scalping },
  { id: 'focus', plan: 'focus', title: 'Linked charts', purpose: 'Linked for', icon: 'layout' },
  { id: 'timeframes', plan: 'timeframes', title: 'Summit timeframes', purpose: 'Timeframes for', icon: 'layout' },
  { id: 'swing', plan: 'timeframes', title: 'Swing trading', purpose: 'Swing trading for', icon: 'clock', tune: swing },
];

export const PRESET_PURPOSE = {
  trade: 'Trade for',
  'chart-focus': 'Chart focus for',
  'two-charts': 'Two charts for',
  scanner: 'Scanner for',
  pnl: 'Pnl for',
  options: 'Options for',
} as const satisfies Record<DeskPerpPresetId, string>;
