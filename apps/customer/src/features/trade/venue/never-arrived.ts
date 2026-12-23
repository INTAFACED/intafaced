/** Orders that had no answer here and were found to have arrived nowhere, by the exchange's name for them. */
const never = new Set<string>();
const watchers = new Set<() => void>();

export function neverArrived(clientOrderId: string): void {
  never.add(clientOrderId.toLowerCase());
  for (const watcher of watchers) watcher();
}
export const arrivedNowhere = (clientOrderId: string | null): boolean => clientOrderId !== null && never.has(clientOrderId.toLowerCase());

export function watchNeverArrived(onChange: () => void): () => void {
  watchers.add(onChange);
  return () => void watchers.delete(onChange);
}
