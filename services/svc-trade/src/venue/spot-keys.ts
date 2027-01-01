import type { SpotConditional } from './spot-conditional-store.js';

export const spotKeys = {
  leg: (row: Pick<SpotConditional, 'owner' | 'clientKey'>, leg: 'tp' | 'close' | 'entry') =>
    `spot-cond:${row.owner}:${row.clientKey}:${leg}`,
  fire: (row: Pick<SpotConditional, 'owner' | 'clientKey'>) => `spot-cond:fire:${row.owner}:${row.clientKey}`,
  /** One of the person's own sales, taken down so that their stop can sell what it held. */
  frees: (row: Pick<SpotConditional, 'owner' | 'clientKey'>, venueClientOrderId: string) =>
    `spot-cond:frees:${row.owner}:${row.clientKey}:${venueClientOrderId.toLowerCase()}`,
};
