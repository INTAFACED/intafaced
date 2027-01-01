import type { SpotConditional } from './spot-conditional-store.js';

export const spotKeys = {
  leg: (row: Pick<SpotConditional, 'owner' | 'clientKey'>, leg: 'tp' | 'close' | 'entry') =>
    `spot-cond:${row.owner}:${row.clientKey}:${leg}`,
  fire: (row: Pick<SpotConditional, 'owner' | 'clientKey'>) => `spot-cond:fire:${row.owner}:${row.clientKey}`,
  /** What is left of a sale at the market goes out again under a key of its own, once it is settled what the one before it sold. */
  sale: (row: Pick<SpotConditional, 'owner' | 'clientKey'>, n: number) => (n === 1 ? spotKeys.fire(row) : `${spotKeys.fire(row)}:try:${n}`),
  /** Which sale of this stop the key is for. Null: none of its sales. */
  saleNumber: (row: Pick<SpotConditional, 'owner' | 'clientKey'>, key: string): number | null => {
    const first = spotKeys.fire(row);
    if (key === first) return 1;
    const n = key.startsWith(`${first}:try:`) ? key.slice(first.length + 5) : '';
    return /^[1-9]\d{0,5}$/.test(n) && n !== '1' ? Number(n) : null;
  },
  /** One of the person's own sales, taken down so that their stop can sell what it held. */
  frees: (row: Pick<SpotConditional, 'owner' | 'clientKey'>, venueClientOrderId: string) =>
    `spot-cond:frees:${row.owner}:${row.clientKey}:${venueClientOrderId.toLowerCase()}`,
};
