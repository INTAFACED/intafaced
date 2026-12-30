import { afterAll, beforeAll, expect, inject, it } from 'vitest';
import { rowOf } from '../../src/fx.js';
import { randomCandles } from '../support/candles.js';
import { WORDS } from '../support/ideas.js';
import { Market, hourly } from '../support/market.js';
import { Lab, door, labDatabase } from '../support/stack.js';

const HOUR = 3_600_000;
const START = Date.UTC(2026, 0, 1);
const candles = randomCandles(5, 1_000, HOUR, START).map(rowOf);
let market: Market;
let lab: Lab;
beforeAll(async () => {
  market = await new Market(
    'BTC',
    '1h',
    candles,
    hourly(START, START, () => '0'),
    START + 900 * HOUR + 2_000,
  ).start();
  lab = new Lab(await labDatabase(inject('postgres')), { LAB_HISTORY_URL: market.url });
  await lab.start();
});
afterAll(async () => {
  await lab?.stop();
  market?.stop();
});

// Catches: an answer to somebody who came through the front door, and a confirmed strategy that the run can't ask about.
it('answers a program on this machine about a confirmed strategy, and nobody who came through a door', async () => {
  const strategyId = await lab.strategy({ from: 'words', text: WORDS });
  const mine = (await lab.get('/v1/strategies')).body.strategies.find((one: { strategyId: string }) => one.strategyId === strategyId);
  const until = START + 900 * HOUR;
  const ask = (headers: Record<string, string>) =>
    fetch(`${lab.url}/internal/wants`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ strategy: mine.strategy, until, since: until, held: null, before: [] }),
    });
  const said = await ask({});
  expect([said.status, await said.json()]).toEqual([
    200,
    expect.objectContaining({ until, want: expect.stringMatching(/^(long|short|flat)$/), both: false }),
  ]);
  for (const from of [door.says('anna'), { 'x-forwarded-for': '203.0.113.7' }, { origin: 'https://example.com' }]) {
    const no = await ask(from);
    expect([no.status, await no.json()]).toEqual([404, expect.objectContaining({ code: 'lab.not_found' })]);
  }
});
