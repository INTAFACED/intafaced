import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { perpsCopy } from '../copy';
import { PANEL_WORDS } from '../PanelGallery';
import type { PerpPanelType } from '../layouts';

export const wordsOf = (panel: DeskPanel) => PANEL_WORDS[panel.type as PerpPanelType];

export const isRecent = (desk: DeskWorkspaceV2, panel: DeskPanel) =>
  panel.type === 'orders' && desk.panels.some((one) => one.type === 'positions');

export function usePanelName(desk: DeskWorkspaceV2, panel: DeskPanel): string {
  const { t } = perpsCopy.useCopy();
  const same = desk.panels.filter((one) => one.type === panel.type);
  const base = t(isRecent(desk, panel) ? 'Recent orders' : wordsOf(panel).name);
  return same.length > 1 ? t('Panel numbered', { name: base, n: same.indexOf(panel) + 1 }) : base;
}
