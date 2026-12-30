import type { Followed, FollowStore } from './warnings.js';

/** The store in memory, for tests. `warnings.pg.test.ts` holds the real one to the same words. */
export class MemoryFollowStore implements FollowStore {
  rows: Followed[] = [];
  private readonly sinces: { chainId: number; account: string; since: bigint }[] = [];
  private readonly same = (a: Pick<Followed, 'userId' | 'chainId' | 'account'>) => (b: Followed) =>
    a.userId === b.userId && a.chainId === b.chainId && a.account === b.account;

  async add(row: Parameters<FollowStore['add']>[0], most: number): Promise<boolean> {
    if (this.rows.some(this.same(row))) return true;
    if ((await this.of(row.userId)).length >= most) return false;
    const { sinceBlock, ...kept } = row;
    this.sinces.push({ chainId: row.chainId, account: row.account, since: sinceBlock });
    this.rows.push({ ...kept, silenceSaid: null, createdAt: new Date('2026-12-30T00:00:00Z') });
    return true;
  }
  async remove(row: Parameters<FollowStore['remove']>[0]): Promise<void> {
    this.rows = this.rows.filter((one) => !this.same(row)(one));
  }
  async of(userId: string): Promise<Followed[]> {
    return this.rows.filter((one) => one.userId === userId);
  }
  async on(chainId: number): Promise<Followed[]> {
    return this.rows.filter((one) => one.chainId === chainId);
  }
  async since(chainId: number, account: string): Promise<bigint | null> {
    const all = this.sinces.filter((one) => one.chainId === chainId && one.account === account).map((one) => one.since);
    return all.reduce<bigint | null>((least, one) => (least === null || one < least ? one : least), null);
  }
  async told(rows: readonly Followed[], block: bigint): Promise<void> {
    this.rows = this.rows.map((one) => (rows.some(this.same(one)) && one.seenBlock < block ? { ...one, seenBlock: block } : one));
  }
  async saidSilence(row: Followed, silenceSaid: string): Promise<void> {
    this.rows = this.rows.map((one) => (this.same(row)(one) ? { ...one, silenceSaid } : one));
  }
}
