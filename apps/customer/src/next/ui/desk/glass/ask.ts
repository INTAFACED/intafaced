/** Whatever on the desk leads to somebody's own trades opens the one line that asks for them. */
const lines = new Set<() => void>();
export const askForTrades = (): void => {
  for (const open of [...lines]) open();
};
export function onAsked(open: () => void): () => void {
  lines.add(open);
  return () => void lines.delete(open);
}

/** The market their play money stood at, so that the way back from somebody's trades ends where they left it. */
let left: string | null = null;
export const placeLeft = (): string | null => left;
export const standsAt = (market: string): void => void (left = market);
