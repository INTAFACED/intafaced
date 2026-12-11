'use client';

import { createContext, useContext, type ReactNode, type RefObject } from 'react';

/**
 * Where the kit's overlays (popovers, dialogs, menus, selects, tooltips) are drawn: the page's body by default, or the
 * element a room names, so an overlay opened from a room with its own palette (the perp desk's Lime A) takes that palette.
 */
const PortalContainerContext = createContext<RefObject<HTMLElement | null> | null>(null);

export function PortalContainer({ container, children }: { container: RefObject<HTMLElement | null>; children: ReactNode }) {
  return <PortalContainerContext.Provider value={container}>{children}</PortalContainerContext.Provider>;
}

/** The container the nearest `PortalContainer` names, or undefined for the page's body. */
export function usePortalContainer(): RefObject<HTMLElement | null> | undefined {
  return useContext(PortalContainerContext) ?? undefined;
}
