/** Until when a press on this review still sends it. */
export const goodUntil = (one: { readonly until: number; readonly goesUntil?: number }): number => one.goesUntil ?? one.until;
