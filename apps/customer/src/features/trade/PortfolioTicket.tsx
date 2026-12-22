import { lazy } from 'react';
export const PortfolioTicket = lazy(() =>
  import('./screen/venue-trade/VenueTrade').then(({ PortfolioTicket }) => ({ default: PortfolioTicket })),
);
export const CommandBuy = lazy(() => import('./screen/venue-trade/VenueTrade').then(({ CommandBuy }) => ({ default: CommandBuy })));
