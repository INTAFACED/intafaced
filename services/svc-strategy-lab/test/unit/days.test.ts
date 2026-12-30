import { randomUUID } from 'node:crypto';
import { aheadAndBehindUtc } from '@intafaced/feature-test-kit';
import { expect, it } from 'vitest';
import type { IdeaRequest } from '@intafaced/strategy-lab-contract';
import { createIdea, ideaRow } from '../../src/lab/ideas.js';
import type { CandleSet, Look } from '../../src/market/history.js';
import { openDatabase } from '../../src/store/db.js';

/** Hands out empty candles: this test is about the days only. */
const history = {
  look: async (coin: string): Promise<Look> => ({ coin, network: 'pretend', time: 0, sizeDecimals: 2, bid: null, ask: null, until: 0 }),
  span: async () => ({ began: null, from: 0, oldest: 0, to: 0 }),
  read: async ({ coin }: Look, _interval: unknown, cuts: readonly number[]): Promise<CandleSet[]> =>
    cuts.slice(1).map((to, i) => ({
      id: randomUUID(),
      source: 'hyperliquid public history' as const,
      network: 'pretend' as const,
      coin,
      spanMs: 3_600_000,
      from: cuts[i]!,
      to,
      rows: [],
      funding: [],
      sizeDecimals: 2,
      sha256: '0'.repeat(64),
    })),
};

it('the days of an idea and the days somebody has seen are the ones asked for, wherever the process and its database are', async () => {
  await aheadAndBehindUtc('strategy-lab-days', async (url) => {
    const sql = openDatabase(url, 2);
    const account = randomUUID();
    await sql`INSERT INTO accounts (id) VALUES (${account})`;
    const asked: IdeaRequest = { name: 'days', coin: 'BTC', interval: '1h', from: '2026-11-01', to: '2026-12-01' };
    const asker = { accountId: account, perHour: 100 };
    const idea = await createIdea({ sql, history }, asker, asked);
    // 30 days, the last 30 percent held back.
    expect(await ideaRow(sql, account, idea.ideaId)).toMatchObject({
      test_from: '2026-11-01',
      test_to: '2026-11-22',
      held_to: '2026-12-01',
    });
    expect(idea.test).toMatchObject({ from: '2026-11-01T00:00:00.000Z', to: '2026-11-22T00:00:00.000Z' });
    const seen = await sql<{ day: string }[]>`SELECT day::text AS day FROM seen_days WHERE account_id = ${account} ORDER BY day`;
    expect([seen.length, seen[0]?.day, seen.at(-1)?.day]).toEqual([21, '2026-11-01', '2026-11-21']);
    // The day it begins to hold back is still closed to a second idea.
    const second = createIdea({ sql, history }, asker, {
      name: 'more',
      coin: 'BTC',
      interval: '1h',
      from: '2026-11-05',
      to: '2026-11-23',
      withoutHeldBack: true,
    });
    await expect(second).rejects.toThrow('2026-11-22 to 2026-12-01');
    await sql.end();
  });
}, 240_000);
