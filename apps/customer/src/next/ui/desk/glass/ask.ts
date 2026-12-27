/** Whatever on the desk leads to somebody's own trades opens the one line that asks for them. */
const lines = new Set<() => void>();
export const askForTrades = (): void => {
  for (const open of [...lines]) open();
};
export function onAsked(open: () => void): () => void {
  lines.add(open);
  return () => void lines.delete(open);
}
