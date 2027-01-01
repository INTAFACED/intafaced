/** The annual report and its export exclude the same sales when their purchase cost is unknown. */
export const missingCost = (coins: readonly string[]): string =>
  `Gains and losses on ${coins.join(', ')} sales are excluded. Some purchases were made elsewhere, so the cost basis is unknown.`;
/** How the file finds out which coins were sold. On the page and in the file itself. */
export const METHODS = { fifo: 'First in, first out', average: 'Average cost' } as const;
export const NO_TAX_SUM = 'This report doesn’t calculate tax owed. Tax rules vary by location.';
