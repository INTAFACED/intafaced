import { expect, it, vi } from 'vitest';
import type { Draft } from '../../plug';
import { spreadSize } from '../../base/spread-size';
import { exchange } from './exchange.testkit';

const order = {
  do: 'open',
  market: 'BTC-PERP',
  side: 'long',
  kind: 'market',
  size: { in: 'base', amount: '0.4' },
  stop: 'none',
  target: 'none',
  cover: 'no',
  spread: { minutes: 30, vary: true },
} as const satisfies Draft;

it('rounds the minimum up once per piece and warns one lot below it', () => {
  expect(spreadSize(order.spread, { lot: '0.00001', minimum: '10', mark: '49999', total: '0.01259' })).toEqual({
    pieces: 60,
    each: '0.0002',
    smallest: '0.0126',
    short: true,
  });
});
it('a repeated press starts one schedule and no immediate order', async () => {
  const x = exchange();
  x.state.practice = true;
  const calls = vi.spyOn(x.asked.api, 'call');
  const tab = x.tab();
  const made = await tab.review(order);
  if ('refused' in made) throw new Error(made.words);
  expect(made.words).toContain('60 market orders');
  expect(made.words).toContain('No stop covers new fills');
  const replies = await Promise.all([tab.send(made), tab.send(made)]);
  expect(replies.map((r) => r.result)).toEqual(['accepted', 'accepted']);
  const starts = calls.mock.calls.filter(([r]) => r.name === 'trade.spread.start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.[1]).toMatchObject({ symbol: 'BTC-PERP', side: 'buy', minutes: 30, totalQty: '0.4', vary: true });
  expect(x.held('BTC-PERP')).toBe('0');
});
it('reviews full-size loss and sends one protected schedule without an immediate entry', async () => {
  const x = exchange();
  x.state.practice = true;
  const calls = vi.spyOn(x.asked.api, 'call');
  const tab = x.tab();
  const made = await tab.review({ ...order, stop: '47000' });
  if ('refused' in made) throw new Error(made.words);
  expect(made.words).toContain('At full size');
  expect(made.words).toMatch(/lose.*USDC/);
  expect(made.words).not.toContain('No stop covers');
  expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
  const starts = calls.mock.calls.filter(([r]) => r.name === 'trade.spread.start');
  expect(starts).toHaveLength(1);
  expect(starts[0]?.[1]).toMatchObject({ stop: '47000', totalQty: '0.4' });
  expect(x.held('BTC-PERP')).toBe('0');
});
// Catches: a large order offered on an exchange whose pieces would fill without a stop, or told as if one stop covered all of it.
it('says on an exchange that holds a stop per piece who holds it, and sends the same one schedule', async () => {
  const x = exchange();
  x.state.spreads = true;
  const calls = vi.spyOn(x.asked.api, 'call');
  const tab = x.tab();
  const made = await tab.review({ ...order, stop: '47000' });
  if ('refused' in made) throw new Error(made.words);
  expect(made.words).toContain('Each piece leaves with its own stop, and the exchange holds it.');
  expect(await tab.send(made)).toMatchObject({ result: 'accepted' });
  const starts = calls.mock.calls.filter(([r]) => r.name === 'trade.spread.start');
  expect(starts.map(([, sent]) => sent)).toEqual([expect.objectContaining({ stop: '47000', totalQty: '0.4', side: 'buy' })]);
  expect(x.held('BTC-PERP')).toBe('0');
});
it('never silently drops an exit, time instruction, or market restriction', async () => {
  const x = exchange();
  x.state.practice = true;
  const tab = x.tab();
  await expect(tab.review({ ...order, stop: '52000' })).resolves.toMatchObject({ refused: 'trade.protection_wrong_side' });
  for (const patch of [
    { target: '55000' },
    { targets: [{ at: '55000', share: '0.5' }] },
    { kind: 'limit' as const, price: '48000' },
    { spread: { minutes: 0, vary: false } },
  ])
    expect(await tab.review({ ...order, ...patch })).toMatchObject({ refused: 'next.spread' });
  x.state.practice = false;
  expect(await x.tab().review(order)).toMatchObject({ refused: 'next.spread' });
});

it('keeps the market held after losing the start reply, even across a reload', async () => {
  const x = exchange();
  x.state.practice = true;
  let connected = false;
  const original = x.asked.api.call;
  const calls = vi.spyOn(x.asked.api, 'call').mockImplementation(async (record, input) => {
    if (record.name === 'trade.spread.change' && connected) return { ok: true as const, data: { today: null, cooling: null, id: null } };
    if (record.name === 'trade.spread.start' || record.name === 'trade.spread.change')
      return { ok: false as const, reason: 'uncertain' as const, message: 'the connection was cut' };
    return original(record, input);
  });
  const tab = x.tab();
  const made = await tab.review(order);
  if ('refused' in made) throw new Error(made.words);
  expect(await tab.send(made)).toMatchObject({ result: 'unanswered' });
  expect(await tab.send(made)).toMatchObject({ result: 'unanswered' });
  const reloaded = x.tab();
  expect(await reloaded.review(order)).toMatchObject({ refused: 'next.held' });
  vi.useFakeTimers();
  vi.stubGlobal('window', { addEventListener: () => undefined, removeEventListener: () => undefined });
  const stop = reloaded.start();
  try {
    await vi.advanceTimersByTimeAsync(4000);
    expect(reloaded.holds.read()).toMatchObject({ value: [{ market: 'BTC-PERP' }] });
    connected = true;
    await vi.advanceTimersByTimeAsync(4000);
    expect(reloaded.holds.read()).toMatchObject({ value: [] });
    expect(reloaded.told.read()).toMatchObject({ value: [{ reached: false }] });
  } finally {
    stop();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
  expect(calls.mock.calls.filter(([r]) => r.name === 'trade.spread.start')).toHaveLength(1);
});
