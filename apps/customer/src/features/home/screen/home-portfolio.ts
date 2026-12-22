import type { Loadable } from '../../../data';
import { useHomePortfolio as useBankPortfolio, type HomePortfolio } from '../../money';
import { useVenueMode, type VenueMode } from '../../trade';

export function portfolioOnceVenueAnswers(venue: VenueMode, bank: Loadable<HomePortfolio>): Loadable<HomePortfolio> {
  if (venue.mode !== 'checking') return bank;
  const bankHoldsNothing = bank.status === 'empty' || (bank.status === 'ready' && bank.data.holdings.length === 0);
  return !venue.retrying || bankHoldsNothing ? { status: 'loading' } : bank;
}

export function useHomePortfolio(unit: Parameters<typeof useBankPortfolio>[0]): Loadable<HomePortfolio> {
  return portfolioOnceVenueAnswers(useVenueMode(), useBankPortfolio(unit));
}
