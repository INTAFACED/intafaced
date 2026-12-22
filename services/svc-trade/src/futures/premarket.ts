import { type Market } from '../spot/types.js';

export function isPremarket(market: Pick<Market, 'kind' | 'status'>): boolean {
  return market.kind === 'futures' && market.status === 'pending';
}
