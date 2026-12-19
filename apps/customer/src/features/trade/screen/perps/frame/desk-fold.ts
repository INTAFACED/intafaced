import { useAppProduct } from '@intafaced/ui/product';
import { useMediaQuery } from '../../../../../shared/outside';
import type { DeskPanel, DeskWorkspaceV2 } from '@intafaced/contracts/desk-layouts-preferences';
import { coreOf, without } from '../layouts';

export type DeskMode = 'phone' | 'laptop' | 'half' | 'full';
const HALF = '(min-width: 2200px)';
const FULL = '(min-width: 3600px)';

export function useDeskMode(): DeskMode {
  const wide = useAppProduct() === 'desktop';
  const half = useMediaQuery(HALF);
  const full = useMediaQuery(FULL);
  return full ? 'full' : half ? 'half' : wide ? 'laptop' : 'phone';
}

const hostOf = (desk: DeskWorkspaceV2, panel: DeskPanel): DeskPanel | undefined =>
  desk.panels.find((one) => one !== panel && (one.id === panel.settings.foldsInto || one.type === panel.settings.foldsInto));

export function deskAsDrawn(saved: DeskWorkspaceV2, mode: DeskMode): DeskWorkspaceV2 {
  const core = coreOf(saved);
  if (mode !== 'laptop') return core;
  return core.panels
    .filter((panel) => typeof panel.settings.foldsInto === 'string' && hostOf(core, panel))
    .reduce((desk, panel) => ({ ...desk, panels: without(desk, panel.id) }), core);
}

export const foldedInto = (saved: DeskWorkspaceV2, drawn: DeskWorkspaceV2, host: DeskPanel): DeskPanel | undefined =>
  coreOf(saved).panels.find(
    (panel) =>
      !drawn.panels.some((one) => one.id === panel.id) && (panel.settings.foldsInto === host.id || panel.settings.foldsInto === host.type),
  );
