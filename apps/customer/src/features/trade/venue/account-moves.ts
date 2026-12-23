export type AccountPart = 'state' | 'orders' | 'fills';
type Hears = (owner: string, part: AccountPart) => void;
type OwnerHears = (owner: string) => void;

const hearers = new Set<Hears>();
const settledHearers = new Set<OwnerHears>();
const reviewHearers = new Set<OwnerHears>();
const liveStreams = new Set<string>();
const liveStreamWatchers = new Set<() => void>();

export function accountMoved(owner: string, part: AccountPart): void {
  for (const hear of Array.from(hearers)) hear(owner, part);
}

export function watchAccountMoves(hear: Hears): () => void {
  hearers.add(hear);
  return () => void hearers.delete(hear);
}

export function setAccountStreamLive(owner: string, live: boolean): void {
  const who = owner.toLowerCase();
  if (live === liveStreams.has(who)) return;
  if (live) liveStreams.add(who);
  else liveStreams.delete(who);
  for (const watcher of Array.from(liveStreamWatchers)) watcher();
}

export function isAccountStreamLive(owner: string | null): boolean {
  return owner !== null && liveStreams.has(owner.toLowerCase());
}

export function watchAccountStreamLive(watcher: () => void): () => void {
  liveStreamWatchers.add(watcher);
  return () => void liveStreamWatchers.delete(watcher);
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
