import type { ReconciliationEvaluationCursor } from '@intafaced/contracts/ledger-reconciliation';
import { after, type EvaluationFeedPort } from './feed-client.js';
import type { ReconciliationAlertStore } from './store.js';

const PAGE = 200;
const MAX_PAGES = 5;
const FEED_OVERLAP_MS = 120_000;
const NIL_ID = '00000000-0000-0000-0000-000000000000';

function later(a: ReconciliationEvaluationCursor | null, b: ReconciliationEvaluationCursor | null) {
  if (!a) return b;
  if (!b) return a;
  return after(b, a) ? b : a;
}

export async function ingestReconciliationEvaluations(store: ReconciliationAlertStore, feed: EvaluationFeedPort): Promise<number> {
  let taken = 0;
  const stored = await store.cursor();
  let at = stored;
  let after: ReconciliationEvaluationCursor | null = stored
    ? { finishedAt: new Date(Date.parse(stored.finishedAt) - FEED_OVERLAP_MS).toISOString(), id: NIL_ID }
    : null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const read = await feed.read({ after, limit: PAGE });
    if (!read.ok) {
      await store.recordFailure(read.message);
      return taken;
    }
    for (const evaluation of read.value.evaluations) {
      try {
        if (await store.ingest(evaluation)) taken++;
      } catch {
        await store.recordFailure(`svc-ops could not store evaluation ${evaluation.run.id}. It reads it again on the next tick.`);
        return taken;
      }
    }
    at = later(at, read.value.next);
    await store.recordRead(at);
    if (read.value.evaluations.length < PAGE) break;
    after = read.value.next;
  }
  return taken;
}
