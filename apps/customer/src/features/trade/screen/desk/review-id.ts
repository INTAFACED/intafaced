import type { Draft } from '../../trade-api';

type Unnumbered = Omit<Draft, 'clientOrderId'>;

const minted = new Map<string, string>();

function hashOf(body: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < body.length; i++) {
    h ^= body.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const bodyOf = ({ tag: _tag, ...draft }: Unnumbered): string => JSON.stringify(draft);

export function reviewIdFor(userId: string, draft: Unnumbered, mint: () => string = () => crypto.randomUUID().slice(0, 8)): string {
  const body = bodyOf(draft);
  const key = `${userId}\n${body}`;
  const known = minted.get(key);
  if (known) return known;
  const id = `desk:${userId}:${hashOf(body)}-${mint()}`;
  minted.set(key, id);
  return id;
}

export function forgetReviewId(id: string): void {
  for (const [key, value] of minted) if (value === id) minted.delete(key);
}
