import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { AssistantCall, AssistantJob } from '@intafaced/contracts/identity-assistant-procedures';
import { propose } from './assistant-jobs.js';

const now = Date.parse('2026-12-31T01:00:00Z');
const job: AssistantJob = {
  id: randomUUID(),
  pairing: 'Q'.repeat(43),
  state: 'open',
  until: new Date(now + 3600000).toISOString(),
  proposals: [],
};
const test = {
  tool: 'test',
  market: 'BTC',
  interval: '1h',
  days: 90,
  rule: 'ema_cross',
  fast: 20,
  slow: 50,
  money: '200',
  order: '50',
  stopPercent: '2',
} as const;
const run = {
  tool: 'prepare_run',
  maxOpen: '150',
  maxLeverage: '1',
  dailyLoss: '5',
  totalLoss: '10',
  ordersPerMinute: 2,
  until: job.until,
} as const;
const add = (from: AssistantJob, call: AssistantCall) => {
  const made = propose(from, call, now);
  if (!made.ok || !made.job) throw new Error('Expected a valid proposal');
  return made.job;
};
it('keeps the same exact amounts between Lab, the run and a recurring payment', () => {
  const first = add(job, { ...test, money: '200.000000', order: '50.00', stopPercent: '2.0' });
  expect(first.proposals).toEqual([test]);
  expect(add(first, test)).toEqual(first);
  const reviewed = add(first, { ...run, maxOpen: '150.0', maxLeverage: '1.0000', dailyLoss: '5.00000', totalLoss: '10.000000' });
  expect(reviewed.proposals).toEqual([test, run]);
  const payment = {
    tool: 'prepare_payment',
    amount: '8.000001',
    asset: 'USDC',
    handle: 'team',
    membership: { chat: 'discord', every: 'week', freeDays: 7, code: 'abcdefghijkl' },
  } as const;
  expect(add(reviewed, payment).proposals).toEqual([test, run, payment]);
  expect(add(reviewed, { ...payment, amount: '8.000000' }).proposals).toEqual([test, run, { ...payment, amount: '8' }]);
});
it('checks exact Lab boundaries and order, leverage and loss limits before taking the slot', () => {
  expect(add(job, { ...test, order: '10', stopPercent: '0.1' }).proposals).toHaveLength(1);
  expect(add(job, { ...test, order: '200', stopPercent: '50' }).proposals).toHaveLength(1);
  for (const change of [{ order: '200.000001' }, { order: '9.999999' }, { stopPercent: '50.000001' }, { stopPercent: '0.099999' }])
    expect(propose(job, { ...test, ...change }, now)).toMatchObject({ ok: false, reason: 'invalid' });
  const checked = add(job, test);
  expect(add(checked, { ...run, maxOpen: '50', maxLeverage: '0.25', dailyLoss: '10' }).proposals).toHaveLength(2);
  for (const change of [{ dailyLoss: '10.000001' }, { maxOpen: '49.999999' }, { maxLeverage: '0.249999' }, { totalLoss: '200.000001' }])
    expect(propose(checked, { ...run, ...change }, now)).toMatchObject({ ok: false, reason: 'invalid' });
});
