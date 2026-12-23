import { lazyPart, STAY_ON_PAGE } from '../../shared/lazy-room';

const load = () => import('./screen/venue-trade/VisitorCoin');
export const VisitorCoinPanes = lazyPart(() => load().then((m) => ({ default: m.VisitorCoinPanes })), STAY_ON_PAGE);
export const VisitorCoinFacts = lazyPart(() => load().then((m) => ({ default: m.VisitorCoinFacts })), STAY_ON_PAGE);
export const VisitorTicket = lazyPart(
  () => import('./screen/venue-trade/VisitorTicket').then((m) => ({ default: m.VisitorTicket })),
  STAY_ON_PAGE,
);
