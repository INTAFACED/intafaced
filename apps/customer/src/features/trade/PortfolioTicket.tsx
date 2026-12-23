import { lazyPart, STAY_ON_PAGE } from '../../shared/lazy-room';
export const PortfolioTicket = lazyPart(
  () => import('./screen/venue-trade/VenueTrade').then(({ PortfolioTicket }) => ({ default: PortfolioTicket })),
  STAY_ON_PAGE,
);
export const CommandBuy = lazyPart(
  () => import('./screen/venue-trade/VenueTrade').then(({ CommandBuy }) => ({ default: CommandBuy })),
  STAY_ON_PAGE,
);
