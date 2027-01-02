/** Where a market is traded, by its name. */
import type { MarketId } from '../../plug.ts';

const PLACES: Readonly<Record<string, string>> = {
  xyz: 'XYZ',
  flx: 'Felix',
  vntl: 'Ventuals',
  hyna: 'HyENA',
  km: 'Kinetiq',
  mkts: 'Kinetiq',
  cash: 'dreamcash',
  para: 'Paragon',
  io: 'EntropyIO',
  abcd: 'ABCDEx',
};
export const placeOf = (m: MarketId): string => {
  const at = m.split(':');
  return at.length > 1 ? (PLACES[at[0]!] ?? at[0]!) : 'Hyperliquid';
};
