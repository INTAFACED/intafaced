import { lazy } from 'react';
export const PortfolioTicket = lazy(() =>
  import('./screen/venue-trade/VenueTrade').then(({ PortfolioTicket }) => ({ default: PortfolioTicket })),
);
