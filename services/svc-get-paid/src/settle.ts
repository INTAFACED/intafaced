import type { App } from './app.js';
import type { Db } from './db.js';
import type { Verdict } from './judge.js';
import { verdictOn, type Whole } from './rows.js';

/**
 * What is over by the judge's word is written down before anything follows from it. So nobody is put out while a payment of theirs could still be sent
 * by us, and somebody who is out isn't charged when they have money again.
 */
export async function settle(app: App, whole: Whole, db: Db = app.sql): Promise<Verdict> {
  const verdict = verdictOn(app, whole);
  // First: whatever stops us after it, nobody loses a time that is theirs.
  if (verdict.excuses.size > 0)
    await db`UPDATE payments SET excused_at = now() WHERE id IN ${db([...verdict.excuses])} AND seen IS NULL AND stop_asked_at IS NULL AND excused_at IS NULL`;
  if (verdict.dies.size > 0)
    await db`UPDATE payments SET dead_at = now() WHERE id IN ${db([...verdict.dies])} AND outcome IS NULL AND seen IS NULL AND dead_at IS NULL`;
  return verdict;
}

/** Sent, and a block that is still to come could show it. Until that is over nobody is put out for not having paid. */
export const mayStillLand = ({ payments }: Whole, now: bigint, retrySeconds: number): boolean =>
  payments.some(
    (p) =>
      p.outcome === null &&
      p.seen === null &&
      p.problem === null &&
      p.valid_before > now &&
      p.sent_at !== null &&
      Date.now() - p.sent_at.getTime() < retrySeconds * 1000,
  );
