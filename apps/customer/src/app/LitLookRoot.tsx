import { SURFACES_ATTRIBUTE, readSurfacesSetting, resolveSurfaces, systemAsksForSolid, useSolidSurfacesRoot } from '@intafaced/ui/a11y';
import { useObscuringBars } from '../shared/obscuring-bars';

export function applyLookSurfaces(root: HTMLElement = document.documentElement): void {
  root.setAttribute(SURFACES_ATTRIBUTE, resolveSurfaces(readSurfacesSetting(), systemAsksForSolid()));
}

export function LitLookRoot() {
  useSolidSurfacesRoot();
  useObscuringBars();
  return null;
}
