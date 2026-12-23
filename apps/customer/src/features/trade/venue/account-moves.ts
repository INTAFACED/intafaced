export type AccountPart = 'state' | 'orders' | 'fills';
type Hears = (owner: string, part: AccountPart) => void;
type OwnerHears = (owner: string) => void;

const hearers = new Set<Hears>();
const settledHearers = new Set<OwnerHears>();
const reviewHearers = new Set<OwnerHears>();

export function accountMoved(owner: string, part: AccountPart): void {
  for (const hear of Array.from(hearers)) hear(owner, part);
}

export function watchAccountMoves(hear: Hears): () => void {
  hearers.add(hear);
  return () => void hearers.delete(hear);
}

export function orderSettled(owner: string): void {
  for (const hear of Array.from(settledHearers)) hear(owner);
}

export function watchOrderSettled(hear: OwnerHears): () => void {
  settledHearers.add(hear);
  return () => void settledHearers.delete(hear);
}

export function orderReviewOpened(owner: string): void {
  for (const hear of Array.from(reviewHearers)) hear(owner);
}

export function watchOrderReview(hear: OwnerHears): () => void {
  reviewHearers.add(hear);
  return () => void reviewHearers.delete(hear);
}
