/** The annual report and its export exclude the same sales when their purchase cost is unknown. */
export const missingCost = (coins: readonly string[]): string =>
  `Gains and losses on ${coins.join(', ')} sales are excluded. Some purchases were made elsewhere, so the cost basis is unknown.`;
