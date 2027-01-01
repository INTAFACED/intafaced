import { expect, it, vi } from 'vitest';
import type { App } from '../../src/app.js';
import { Jobs } from '../../src/domain/jobs.js';

const begun: string[] = [];
vi.mock('../../src/domain/build.js', async (real) => ({
  ...(await real<typeof import('../../src/domain/build.js')>()),
  buildRecord: async (_app: unknown, job: { address: string }) => void begun.push(`record ${job.address}`),
  readAccount: async (_app: unknown, { address }: { address: string }) => void begun.push(`follow ${address}`),
}));
vi.mock('../../src/domain/forget.js', () => ({ forget: async () => ({ left: 'nothing', says: '' }) }));

// Catches (#19542): a round that read its list before a deletion ended, and then asks the exchange about the deleted address once more.
it.each(['records', 'followed'])(
  'a deletion that ends between a round’s list of %s and its start: nothing begins for it, and the next round goes on',
  async (which) => {
    const [deleted, stays] = ['0xde1e7ed', '0x57a75'];
    let after: () => Promise<unknown> = async () => undefined;
    const sql = async (words: TemplateStringsArray) => {
      const text = words.join('');
      const isList =
        which === 'records' ? text.includes("WHERE state = 'reading' ORDER BY") : text.includes('SELECT address FROM accounts');
      if (!isList) return [];
      const rows = [deleted, stays].map((address) => ({ id: address, address, asked_from_ms: null, caller: address }));
      // The database has answered, and before the answer is here somebody deletes the record.
      await after();
      return rows;
    };
    const nothing = () => undefined;
    const app = {
      sql,
      settings: { weightPerMinute: 100, followSeconds: 900, keepDays: 90 },
      pace: { done: nothing, expects: nothing, forget: nothing },
      venue: { for: nothing, now: async () => 0, forget: nothing },
      log: { info: nothing, warn: nothing },
    } as unknown as App;
    const jobs = new Jobs(app);
    after = () => jobs.remove(deleted, deleted);
    const word = which === 'records' ? 'record' : 'follow';

    begun.length = 0;
    await jobs.tick();
    await jobs.stop();
    expect(begun).toEqual([`${word} ${stays}`]);

    // Asked for again later, it is read like any other.
    after = async () => undefined;
    begun.length = 0;
    await jobs.tick();
    await jobs.stop();
    expect(begun).toEqual([`${word} ${deleted}`, `${word} ${stays}`]);
  },
);
