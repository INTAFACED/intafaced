import type { WriteOutcome } from '../rooms/write';

export type CancelBucket = 'cancelled' | 'refused' | 'unconfirmed' | 'notSent';

export type CancelRow = { id: string; symbol: string; bucket: CancelBucket; text: string };

export type CancelCounts = Record<CancelBucket, number> & { total: number; pending: number };

export function cancelCounts(rows: readonly CancelRow[], total: number, { running = false }: { running?: boolean } = {}): CancelCounts {
  const counts: CancelCounts = { cancelled: 0, refused: 0, unconfirmed: 0, notSent: 0, pending: 0, total };
  for (const row of rows) counts[row.bucket] += 1;
  const unreached = Math.max(0, total - rows.length);
  if (running) counts.pending = unreached;
  else counts.notSent += unreached;
  return counts;
}

export function bucketOf(outcome: WriteOutcome<unknown>): { bucket: CancelBucket | null; stop: boolean } {
  switch (outcome.kind) {
    case 'done':
      return { bucket: 'cancelled', stop: false };
    case 'refused':
      return { bucket: 'refused', stop: false };
    case 'blocked':
      return { bucket: 'notSent', stop: true };
    case 'uncertain':
      return { bucket: 'unconfirmed', stop: true };
    case 'idle':
      return { bucket: null, stop: true };
  }
}

export const CANCEL_BUCKET_ORDER: readonly CancelBucket[] = ['cancelled', 'refused', 'unconfirmed', 'notSent'];
