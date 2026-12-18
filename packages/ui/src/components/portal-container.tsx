'use client';

import { createContext, useContext, type ReactNode, type RefObject } from 'react';

const PortalContainerContext = createContext<RefObject<HTMLElement | null> | null>(null);

export function PortalContainer({ container, children }: { container: RefObject<HTMLElement | null>; children: ReactNode }) {
  return <PortalContainerContext.Provider value={container}>{children}</PortalContainerContext.Provider>;
}

export function usePortalContainer(): RefObject<HTMLElement | null> | undefined {
  return useContext(PortalContainerContext) ?? undefined;
}
