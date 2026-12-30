import { createHash } from 'node:crypto';
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { AddressReader } from '@intafaced/address-reader';
import { afterEach, expect, it, vi } from 'vitest';
import { freshFiles } from './fresh-file.testkit.js';
import { ReadingFile } from './reading-file.js';
import { traderPast } from './trader-past.js';

const DAY = 86_400_000;
const NOW = 20_000 * DAY;
const ADDRESS = `0x${'a1b2'.repeat(10)}`;
const QUESTION = { address: ADDRESS, startMs: NOW - 90 * DAY, endMs: NOW };
const drawn = { accountValueHistory: [[NOW - 100 * DAY, '1000.0']], pnlHistory: [[NOW - 100 * DAY, '0.0']], vlm: '0.0' };
const trade = (n: number) => ({
  coin: 'BTC',
  px: '60000.0',
  sz: '0.01',
  side: 'B',
  time: NOW - DAY - n * 60_000,
  startPosition: '0.0',
  dir: 'Open Long',
  closedPnl: '0.0',
  hash: '0x0',
  oid: n,
  tid: n,
  crossed: true,
  fee: '0.27',
  feeToken: 'USDC',
});
const ANSWERS: Readonly<Record<string, unknown>> = {
  allPerpMetas: [{ universe: [{ name: 'BTC' }], collateralToken: 0 }],
  clearinghouseState: { time: NOW, marginSummary: { accountValue: '1000.0' }, assetPositions: [] },
  userFills: [trade(1), trade(2)],
  userRole: { role: 'user' },
  userAbstraction: 'default',
  spotClearinghouseState: { balances: [] },
  portfolio: ['day', 'week', 'month', 'allTime', 'perpDay', 'perpWeek', 'perpMonth', 'perpAllTime'].map((name) => [name, drawn]),
};
const file = freshFiles();
const closes: (() => void)[] = [];
afterEach(() => {
  for (const close of closes.splice(0)) close();
});

/** The program that reads, from its start to its end. `stuck`: the exchange doesn't answer that question. */
async function program({ path, asked, stuck = null }: { path: string; asked: string[]; stuck?: string | null }) {
  const kept = new ReadingFile(path);
  const addresses = new AddressReader({
    clock: Date.now,
    allowance: { held: () => undefined, room: async () => undefined },
    fetch: async (_url, { body, signal }) => {
      const { type } = JSON.parse(body);
      asked.push(type);
      if (type === stuck)
        await new Promise((_, refuse) => signal?.addEventListener('abort', () => refuse(new Error('cut')), { once: true }));
      return { ok: true, status: 200, text: async () => JSON.stringify(ANSWERS[type] ?? []) };
    },
  });
  const prices = { pastCandles: async () => [], pastFunding: async () => ({ rows: [], isFull: false }) };
  const book = () => Promise.reject(new Error('no book'));
  const answers = traderPast({ addresses, prices, listed: () => [], book, dexs: [], kept, staysMs: 1 });
  const server = http.createServer((req, res) => void answers(req, res));
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const at = server.address();
  const port = typeof at === 'object' && at ? at.port : 0;
  let isOver = false;
  const close = () => {
    if (isOver) return;
    isOver = true;
    addresses.close();
    server.closeAllConnections();
    server.close();
    kept.close();
  };
  closes.push(close);
  const ask = (question = QUESTION) =>
    fetch(`http://127.0.0.1:${port}/trader-past/account`, { method: 'POST', body: JSON.stringify({ ...question, funding: 'later' }) }).then(
      async (res) => ({ status: res.status, body: await res.json() }),
      () => null,
    );
  return { ask, close };
}
const rowsOf = (path: string): string => {
  const db = new DatabaseSync(path);
  const all = JSON.stringify([db.prepare('SELECT * FROM begun').all(), db.prepare('SELECT * FROM answers').all()]);
  db.close();
  return all;
};

// Catches: minutes of reading that begin again with every new version of this program, so that nobody ever gets the answer.
it('goes on after a restart where it stopped, and asks the exchange nothing twice', async () => {
  const [path, asked] = [file(), Array<string>()];
  const first = await program({ path, asked, stuck: 'portfolio' });
  const cut = first.ask();
  // All the others are there, and one is missing.
  await vi.waitFor(() => expect(JSON.parse(rowsOf(path))[1]).toHaveLength(new Set(asked).size - 2));
  const before = asked.splice(0);
  expect(before).toContain('userFills');
  // Nothing in the file says whose past it is.
  expect(rowsOf(path).toLowerCase()).not.toContain(ADDRESS.slice(2));
  first.close();
  expect((await cut)?.status ?? 503).toBe(503);

  const second = await program({ path, asked });
  const got = await second.ask();
  expect(got?.status).toBe(200);
  expect(got?.body).toMatchObject({ fills: { length: 2 } });
  expect(asked.filter((type) => type !== 'allPerpMetas')).toEqual(['portfolio']);
  // It arrived, so nothing of it stays, and the next question reads anew.
  await vi.waitFor(() => expect(rowsOf(path)).toBe('[[],[]]'));
  asked.length = 0;
  await second.ask();
  expect(asked.filter((type) => type !== 'allPerpMetas').sort()).toEqual(before.filter((type) => type !== 'allPerpMetas').sort());
});

// Catches: what they held read half an hour before their trades, or an answer nobody can read that is told again and again.
it('keeps nothing for longer than half an hour, and nothing of another span of time', async () => {
  const path = file();
  let now = NOW;
  const kept = new ReadingFile(path, () => now);
  closes.push(() => kept.close());
  const ask = vi.fn(async () => ({ told: 1 }));
  await kept.begin('a').once('question', ask);
  await kept.begin('a').once('question', ask);
  expect(ask).toHaveBeenCalledTimes(1);
  await kept.begin('b').once('question', ask);
  expect(ask).toHaveBeenCalledTimes(2);
  now += 31 * 60_000;
  await kept.begin('a').once('question', ask);
  expect(ask).toHaveBeenCalledTimes(3);
  expect(rowsOf(path)).not.toContain(createHash('sha256').update('b').digest('hex'));
  // Two who ask at once are one question, and one that failed is asked again.
  const fails = vi.fn(() => Promise.reject(new Error('down')));
  const { once } = kept.begin('c');
  await Promise.all([once('x', fails), once('x', fails)].map((one) => expect(one).rejects.toThrow('down')));
  await expect(once('x', fails)).rejects.toThrow('down');
  expect(fails).toHaveBeenCalledTimes(2);
});
