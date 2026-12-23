import { createContext, useContext, type ReactNode } from 'react';

type PortalHeading = { title: string; purpose: string; action?: ReactNode };

export const PortalHeadingContext = createContext<PortalHeading | null>(null);

export function usePortalHeading(): PortalHeading {
  return useContext(PortalHeadingContext) ?? { title: '', purpose: '' };
}
