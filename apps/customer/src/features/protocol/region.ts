import { createContext, useContext } from 'react';

const REGION_BLOCKED_CODE = 'edge.geo_blocked';
const REGION_NOT_SERVED_CODE = 'denied.region_blocked';

export const isRegionBlocked = (code: string | undefined | null): boolean =>
  code === REGION_BLOCKED_CODE || code === REGION_NOT_SERVED_CODE;

export const RegionContext = createContext(false);
export const useRegionBlocked = (): boolean => useContext(RegionContext);
