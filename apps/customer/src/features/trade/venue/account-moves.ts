export type AccountPart = 'state' | 'orders' | 'fills';
type Hears = (owner: string, part: AccountPart) => void;

const hearers = new Set<Hears>();

export function accountMoved(owner: string, part: AccountPart): void {
  for (const hear of Array.from(hearers)) hear(owner, part);
}

export function watchAccountMoves(hear: Hears): () => void {
  hearers.add(hear);
  return () => void hearers.delete(hear);
}
