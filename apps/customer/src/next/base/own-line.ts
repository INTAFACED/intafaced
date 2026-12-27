/**
 * Whatever leads whoever trades here to their own trades opens the one line that asks for them. It lies on the desk and on the phone's page of a coin, so
 * from any other room the wish waits until that is there.
 */
const lines = new Set<() => void>();
let waits = false;
export function askForTrades(): void {
  waits = !lines.size;
  for (const open of Array.from(lines)) open();
}
export function onAsked(open: () => void): () => void {
  lines.add(open);
  if (waits) {
    waits = false;
    queueMicrotask(() => lines.has(open) && open());
  }
  return () => void lines.delete(open);
}
