import { lazy } from 'react';
import { lazyPart, STAY_ON_PAGE } from '../../shared/lazy-room';
export const PortfolioTicket = lazy(() =>
  import('./screen/venue-trade/VenueTrade').then(({ PortfolioTicket }) => ({ default: PortfolioTicket })),
);
export const CommandBuy = lazyPart(
  () => import('./screen/venue-trade/VenueTrade').then(({ CommandBuy }) => ({ default: CommandBuy })),
  STAY_ON_PAGE,
);
