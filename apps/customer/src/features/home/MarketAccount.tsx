import { lazyPart, STAY_ON_PAGE } from '../../shared/lazy-room';
export const MarketAccountScope = lazyPart(() => import('./screen/MarketAccount'), STAY_ON_PAGE);
