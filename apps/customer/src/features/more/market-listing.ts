export type ReviewablePurchase = { id: string; listingId: string; status: string; createdAt?: string };

const REVIEWABLE_STATUSES: readonly string[] = ['settled', 'released'];

export function reviewablePurchase<T extends ReviewablePurchase>(rows: readonly T[], listingId: string): T | null {
  const own = rows.filter((row) => row.listingId === listingId && REVIEWABLE_STATUSES.includes(row.status));
  own.sort((a, b) => Date.parse(b.createdAt ?? '') - Date.parse(a.createdAt ?? ''));
  return own[0] ?? null;
}

function digest(text: string): string {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(text)) {
    hash ^= byte;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function reviewKey(purchaseId: string, score: number, text: string): string {
  return `review:${purchaseId}:${score}:${digest(text.trim())}`;
}
