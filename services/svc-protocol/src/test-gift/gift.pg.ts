import type { Sql } from 'postgres';
import { z } from 'zod';
import { TEST_GIFT_STATES } from '@intafaced/contracts/protocol-embedded-wallet';
import type { TestGiftRow, TestGiftStore } from './gift.js';

const GiftRow = z.object({
  user_id: z.string(),
  address: z.string(),
  state: z.enum(TEST_GIFT_STATES),
  retrying: z.boolean(),
  at: z.union([z.date(), z.string()]),
});

const toRow = (r: z.infer<typeof GiftRow>): TestGiftRow => ({
  userId: r.user_id,
  address: r.address,
  state: r.state,
  retrying: r.retrying,
  at: new Date(r.at),
});

export class PostgresTestGiftStore implements TestGiftStore {
  constructor(private readonly sql: Sql) {}

  async find(userId: string): Promise<TestGiftRow | null> {
    const [row] = GiftRow.array().parse(
      await this.sql`SELECT user_id, address, state, retrying, at FROM protocol.test_gifts WHERE user_id = ${userId}`,
    );
    return row ? toRow(row) : null;
  }

  async report(input: TestGiftRow): Promise<TestGiftRow> {
    await this.sql`
      INSERT INTO protocol.test_gifts (user_id, address, state, retrying, at, reported_at)
      VALUES (${input.userId}, ${input.address}, ${input.state}, ${input.retrying}, ${input.at.toISOString()}, now())
      ON CONFLICT (user_id) DO UPDATE
        SET address = EXCLUDED.address, state = EXCLUDED.state, retrying = EXCLUDED.retrying, at = EXCLUDED.at,
            reported_at = now()
        WHERE protocol.test_gifts.at <= EXCLUDED.at`;
    const held = await this.find(input.userId);
    if (!held) throw new Error('protocol.test_gifts refused the report but holds none for this person');
    return held;
  }
}
