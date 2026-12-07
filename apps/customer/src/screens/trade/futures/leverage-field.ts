/** The margin step's leverage box on `symbol`: the ticket's "no leverage set" refusal takes the trader there (issue 14400). */
export const leverageFieldId = (symbol: string) => `venue-leverage-${symbol}`;
