import type { ProtocolTestGift, TestGiftState } from '@intafaced/contracts/protocol-embedded-wallet';

export interface TestGiftRow {
  userId: string;
  address: string;
  state: TestGiftState;
  retrying: boolean;
  at: Date;
}

export interface TestGiftStore {
  find(userId: string): Promise<TestGiftRow | null>;
  report(row: TestGiftRow): Promise<TestGiftRow>;
}

export const giftOut = (row: TestGiftRow | null): ProtocolTestGift | null =>
  row ? { state: row.state, retrying: row.retrying, at: row.at.toISOString() } : null;

export class MemoryTestGiftStore implements TestGiftStore {
  private readonly rows = new Map<string, TestGiftRow>();

  async find(userId: string): Promise<TestGiftRow | null> {
    return this.rows.get(userId) ?? null;
  }

  async report(row: TestGiftRow): Promise<TestGiftRow> {
    const held = this.rows.get(row.userId);
    if (held && held.at.getTime() > row.at.getTime()) return held;
    this.rows.set(row.userId, { ...row });
    return row;
  }
}

export const unwiredTestGiftStore: TestGiftStore = {
  find: async () => null,
  report: async () => {
    throw new Error('test gift store is not wired');
  },
};
