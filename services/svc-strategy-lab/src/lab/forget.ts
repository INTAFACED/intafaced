import type { DeletedIdeaReply } from '@intafaced/strategy-lab-contract';
import { lockAccount, type Sql } from '../store/db.js';
import { DAY, OURS, counts, ideaRow, triesOn } from './ideas.js';

/**
 * Deletes an idea for good: its name, the words and rules that were tried in it, its tests, trades, results and candles. What the lab made of
 * the same rules on other markets goes too, unless another idea still has them. The number of tries stays, and so do the days that were seen:
 * nobody can delete their way to a second final check.
 */
export async function deleteIdea(sql: Sql, accountId: string, id: string): Promise<DeletedIdeaReply> {
  return sql.begin(async (tx) => {
    await lockAccount(tx, accountId);
    const idea = await ideaRow(tx, accountId, id);
    const [last] = await tx<{ at: string }[]>`
      SELECT greatest(i.created_at, max(t.started_at))::text AS at FROM ideas i LEFT JOIN tests t ON t.idea_id = i.id WHERE i.id = ${id} GROUP BY i.id`;
    // Locked, so that a test that is just being worked out finds nothing to store its result in.
    const tests = await tx<{ id: string; idea_id: string; strategy_id: string; kind: string; failure_code: string | null }[]>`
      SELECT t.id, t.idea_id, t.strategy_id, t.kind, t.failure_code
        FROM tests t JOIN ideas i ON i.id = t.idea_id JOIN strategies s ON s.id = t.strategy_id
       WHERE t.account_id = ${accountId} AND (t.idea_id = ${id} OR (i.for_markets
         AND (s.strategy - 'coin' - 'name') IN (SELECT s1.strategy - 'coin' - 'name' FROM tests t1 JOIN strategies s1 ON s1.id = t1.strategy_id WHERE t1.idea_id = ${id})
         AND NOT EXISTS (
           SELECT 1 FROM tests t2 JOIN ideas i2 ON i2.id = t2.idea_id JOIN strategies s2 ON s2.id = t2.strategy_id
            WHERE t2.account_id = ${accountId} AND i2.id <> ${id} AND NOT i2.for_markets
              AND (s2.strategy - 'coin' - 'name') = (s.strategy - 'coin' - 'name'))))
         FOR UPDATE OF t`;
    const testIds = tests.map((t) => t.id);
    await tx`
      INSERT INTO gone_tests (id, account_id, coin, kind, daily_sharpe, started_at, finished_at)
      SELECT t.id, t.account_id, t.coin, t.kind, t.sharpe * sqrt(${DAY} / i.span_ms::double precision), t.started_at, t.finished_at
        FROM tests t JOIN ideas i ON i.id = t.idea_id WHERE t.id = ANY(${testIds}::uuid[]) AND ${counts(tx)}`;
    await tx`DELETE FROM test_trades WHERE test_id = ANY(${testIds}::uuid[])`;
    await tx`DELETE FROM tests WHERE id = ANY(${testIds}::uuid[])`;

    const ideas = await tx<{ id: string; test_set: string; held_set: string | null }[]>`
      SELECT i.id, i.test_set, i.held_set FROM ideas i
       WHERE i.id = ${id} OR (i.for_markets AND i.id = ANY(${tests.map((t) => t.idea_id)}::uuid[]) AND NOT EXISTS (SELECT 1 FROM tests t WHERE t.idea_id = i.id))`;
    const ideaIds = ideas.map((i) => i.id);
    await tx`
      INSERT INTO gone_ideas (id, account_id, coin, tries_elsewhere, created_at)
      SELECT id, account_id, coin, tries_elsewhere, created_at FROM ideas WHERE id = ANY(${ideaIds}::uuid[])`;
    await tx`UPDATE seen_days SET idea_id = NULL WHERE idea_id = ANY(${ideaIds}::uuid[])`;
    await tx`DELETE FROM ideas WHERE id = ANY(${ideaIds}::uuid[])`;
    await tx`DELETE FROM candle_sets WHERE id = ANY(${ideas.flatMap((i) => (i.held_set === null ? [i.test_set] : [i.test_set, i.held_set]))}::uuid[])`;

    // The words. With them goes what was typed for this coin before and never tested: nobody can see it any more, so nobody could delete it.
    const until = last?.at ?? null;
    const strategies = await tx<{ hash: string }[]>`
      DELETE FROM strategies s
       WHERE s.account_id = ${accountId} AND NOT EXISTS (SELECT 1 FROM tests t WHERE t.strategy_id = s.id)
         AND (s.id = ANY(${tests.map((t) => t.strategy_id)}::uuid[]) OR (s.strategy ->> 'coin' = ${idea.coin} AND s.confirmed_at <= ${until}::timestamptz))
      RETURNING s.hash`;
    await tx`
      WITH gone AS (
        DELETE FROM drafts d
         WHERE d.account_id = ${accountId} AND NOT EXISTS (SELECT 1 FROM strategies s WHERE s.account_id = d.account_id AND s.hash = d.hash)
           AND (d.hash = ANY(${strategies.map((s) => s.hash)}::text[]) OR (d.strategy ->> 'coin' = ${idea.coin} AND d.created_at <= ${until}::timestamptz))
        RETURNING d.id, d.account_id, d.created_at)
      INSERT INTO gone_drafts (id, account_id, created_at) SELECT id, account_id, created_at FROM gone WHERE created_at > now() - interval '1 hour'`;

    const { here } = await triesOn(tx, accountId, idea.coin);
    const finalUsed = tests.some((t) => t.idea_id === id && t.kind === 'final' && t.failure_code !== OURS);
    return { ideaId: id, coin: idea.coin, triesKept: here, finalUsed, says: saysGone(idea.coin, here, finalUsed) };
  });
}

function saysGone(coin: string, tries: number, finalUsed: boolean): string {
  const gone = 'Deleted for good: your words, the rules, the tests and their results.';
  if (tries === 0) return `${gone} Nothing was tried on ${coin}, so nothing of it counts.`;
  const often = tries === 1 ? 'once' : `${tries} times`;
  return `${gone} One thing stays, without your words: that you have tried ${often} on ${coin}, with a bare number for how each try did${finalUsed ? ', and that the final check of these days is used up' : ''}. Without that, luck would soon look like skill.`;
}
