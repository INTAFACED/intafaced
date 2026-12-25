import { beforeEach, expect, it, vi } from 'vitest';
import type { Reading } from '../../customer/src/next/night';
import { Exchange } from '../../customer/src/next/night/storm.testkit';

const disk = new Map<string, string>();
vi.mock('@raycast/api', () => ({
  LocalStorage: {
    getItem: async (key: string) => disk.get(key),
    setItem: async (key: string, value: string) => void disk.set(key, value),
    removeItem: async (key: string) => void disk.delete(key),
  },
}));
const { ask } = await import('./answer');
const { keepAddress, keepKnown } = await import('./keep');
const { failedText, haveText, hurtText, plain, safeText } = await import('./words');

const ME = `0x${'aB'.repeat(20)}`;
const KEY = `0x${'c'.repeat(64)}`;
const SEED = 'abandon ability able about above absent absorb abstract absurd abuse access accident';
beforeEach(() => disk.clear());

/** 1 BTC bought at 100 with a stop at 95, on 20.019 dollars. */
function safe(more: Partial<Reading['account']['terms']> = {}): Reading {
  const x = new Exchange('person');
  x.cash[''] = 20.019;
  x.held = [{ id: 'BTC', size: 1, mark: 100, entry: 100, leverage: 10, shared: true, own: 0, funding: 0, book: [[99.99, 20]] }];
  x.stops = [{ id: 'BTC', at: 95, size: 0, whole: true, worst: 85.5, type: 'market', time: 1, target: null }];
  const reading = x.reading();
  return { ...reading, account: { ...reading.account, terms: { ...reading.account.terms, dollars: 0n, ...more } } };
}

// Catches: a private key that lies on the disk because somebody pasted the wrong thing.
it('never writes down a private key or secret words, and says why', async () => {
  for (const text of [KEY, KEY.slice(2), SEED, ` ${KEY}\n`, `${ME} ${KEY}`]) {
    expect(await keepAddress(text)).toMatch(/private key|secret words/);
    expect(disk.size).toBe(0);
  }
  expect(await keepAddress(` ${ME} `)).toBeNull();
  expect([...disk]).toEqual([['address', ME.toLowerCase()]]);
});

// Catches: a "Yes" where nothing was read.
it('has no answer without an address, without a reader, after a failure and after a long silence', async () => {
  expect(await ask(async () => safe())).toEqual({ is: 'no address' });
  await keepAddress(ME);
  expect(await ask(null)).toMatchObject({ is: 'no answer' });
  expect(await ask(() => Promise.reject(new Error('TEST')))).toMatchObject({ is: 'no answer' });
  vi.useFakeTimers();
  try {
    const silent = ask(() => new Promise(() => {}));
    await vi.advanceTimersByTimeAsync(26_000);
    expect(await silent).toMatchObject({ is: 'no answer' });
  } finally {
    vi.useRealTimers();
  }
});

// Catches: a trading key that somebody added later and that is waved through, because another one was known.
it('asks about a program that may trade, and again about each new one', async () => {
  await keepAddress(ME);
  const key = (id: string) => ({ id, name: 'bot', untilMs: null });
  const one = async (...ids: string[]) => {
    const shown = await ask(async () => safe({ tradingKeys: ids.map(key) }));
    return shown.is === 'told' ? [shown.told.safe.is, shown.told.asks] : shown;
  };
  expect(await one('0x1')).toEqual(['cant tell', ['0x1']]);
  await keepKnown(['0x1']);
  expect(await one('0x1')).toEqual(['yes', []]);
  expect(await one('0x1', '0x2')).toEqual(['cant tell', ['0x1', '0x2']]);
  await keepAddress(`0x${'1'.repeat(40)}`);
  expect((await one('0x1')) as unknown[]).toEqual(['cant tell', ['0x1']]);
});

// Catches: money rounded up, and an answer that hides what it can't see.
it('says the money to the cent and rounded down, the time, and what it can’t see', async () => {
  await keepAddress(ME);
  const shown = await ask(async () => safe());
  if (shown.is !== 'told') throw new Error('no answer');
  expect(haveText(shown.told)).toContain('# $20.01\n');
  expect(safeText(shown.told)).toMatch(/^# Yes\n/);
  for (const text of [safeText, hurtText, haveText].map((say) => say(shown.told)))
    expect(text).toMatch(/Checked at \d.*Beta accounts can’t be shown here\.$/);
  expect(failedText('TEST')).toMatch(/^# I can’t tell/);
});

it('a market named like a link stays text', () => {
  expect(plain('[x](https://a.b) ![y](c)\n# z')).toBe('\\[x\\]\\(https://a.b\\) \\!\\[y\\]\\(c\\) \\# z');
});
