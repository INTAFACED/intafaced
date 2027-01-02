import { expect, it } from 'vitest';
import { runState } from '../plug/rooms/ai.ts';
import type { AssistantJob } from '../plug/person.ts';
import type { AloneRun } from '../plug/alone.ts';
import type { PayItem } from '../plug/pay.ts';
import { job as readJob, paid } from '../live/rooms/your-ai/index.ts';
import { preparedOf } from '../ui/rooms/pay/prepared.ts';
import { allowsOf, lineOf } from '../ui/rooms/your-ai/state.ts';
const partial = <T>(v: Partial<T>) => v as T;
it('uses current positions for a job, and requires a confirmed empty exchange before saying closed', () => {
  const job = partial<AssistantJob>({ id: 'J' });
  const run = partial<AloneRun>({ id: 'J', state: 'over', holds: [] });
  const snapshot = (...value: AloneRun[]) => ({ is: 'known' as const, at: 1000, value });
  expect(runState(job, snapshot(), 1001)).toBe('not_started');
  expect(runState({ ...job, reviewedTest: 'T' }, snapshot(), 1001)).toBe('unknown');
  expect(runState(job, snapshot({ ...run, state: 'running' }), 1001)).toBe('running');
  expect(runState(job, snapshot({ ...run, state: 'waiting' }), 1001)).toBe('waiting');
  const holds = [{ side: 'long' as const, coin: 'BTC', size: '1', stop: null }];
  expect(runState(job, snapshot({ ...run, holds, closing: true }), 1001)).toBe('stopping');
  expect(runState(job, snapshot({ ...run, holds }), 1001)).toBe('open');
  expect(runState(job, snapshot(run), 1001)).toBe('unknown');
  const at = new Date(1000).toISOString();
  const stopped = { ...job, stopped: { at, reason: 'user_stop' as const, exposure: { at, state: 'closed' as const } } };
  expect(runState(stopped, snapshot(run), 1001)).toBe('closed');
  expect(runState(stopped, snapshot({ ...run, leaving: true }), 1001)).toBe('unknown');
  expect(runState(stopped, snapshot({ ...run, holds: null }), 1001)).toBe('unknown');
  expect(runState(stopped, snapshot(run), 30000)).toBe('unknown');
});

// Catches: a refused start that reads as one that may trade for good (#21631), and a refusal on one device that hides what another began.
it('takes a refused start as not begun only where a fresh list has no run of it', () => {
  const job = partial<AssistantJob>({ id: 'J', reviewedTest: 'T', refused: { at: new Date(900).toISOString(), words: 'Not enough.' } }),
    read = (value: AloneRun[], of = job, now = 1001) => runState(of, { is: 'known', at: 1000, value }, now);
  expect(read([])).toBe('not_started');
  expect(read([], job, 30000)).toBe('unknown');
  expect(runState(job, { is: 'unknown', why: 'no answer' }, 1001)).toBe('unknown');
  expect(read([], { ...job, ownerSawStart: true })).toBe('unknown');
  expect(read([], { ...job, stopped: { at: new Date(1000).toISOString(), reason: 'user_stop' } })).toBe('unknown');
  expect(read([partial<AloneRun>({ id: 'J', state: 'waiting' })])).toBe('waiting');
  expect(read([partial<AloneRun>({ id: 'J', state: 'running' })])).toBe('running');
});

// Catches: "Whether it trades can't be read" for good about a start that broke off or was taken back before it could trade (#21554).
it('knows that a start which ended before it began never traded, with or without a word about its stop', () => {
  const job = partial<AssistantJob>({ id: 'J' }),
    never = partial<AloneRun>({ id: 'J', state: 'over', began: null, holds: [], leaving: false, closing: false }),
    at = new Date(1000).toISOString(),
    read = (more: Partial<AloneRun>, of = job, now = 1001) => runState(of, { is: 'known', at: 1000, value: [{ ...never, ...more }] }, now);
  for (const of of [
    job,
    { ...job, state: 'ended' as const },
    { ...job, reviewedTest: 'T' },
    { ...job, stopped: { at, reason: 'user_stop' as const } },
    { ...job, stopped: { at, reason: 'user_stop' as const, exposure: { at, state: 'unknown' as const } } },
  ])
    expect(read({}, of)).toBe('never');
  // Its account can't be read. That it never began is known all the same.
  expect(read({ holds: null })).toBe('never');
  // One that began, or whose last order has no answer yet, still has to be confirmed, and an old list says nothing.
  expect(read({ began: 500 })).toBe('unknown');
  expect(read({ leaving: true })).toBe('unknown');
  expect(read({ closing: true })).toBe('unknown');
  expect(read({ holds: [{ side: 'long', coin: 'BTC', size: '1', stop: null }] })).toBe('open');
  expect(read({ state: 'waiting' })).toBe('waiting');
  expect(read({}, job, 30000)).toBe('unknown');
});

it('ages the list separately from the last trading figures and a failed read', () => {
  const job = partial<AssistantJob>({ id: 'J' });
  const run = partial<AloneRun>({ id: 'J', state: 'running', made: { at: 1000, today: '0' }, inAll: '0' });
  const before = { is: 'known' as const, at: 1000, value: [run] };
  const later = { ...before, at: 21000 };
  expect(runState(job, before, 21000)).toBe('unknown');
  expect(runState(job, later, 21000)).toBe('running');
  expect(later.value[0]?.made?.at).toBe(1000);
  expect(runState(job, { ...later, is: 'old' }, 21001)).toBe('unknown');
});

/** What the service keeps of two models that ask for the same: one prepared the payment last, the other first and with its test still under way. */
const ID = '52a39e5e-45f0-8a08-84d3-184d43e12345',
  END = '2027-01-02T12:00:00.000Z',
  idea = {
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
  } as const,
  limits = {
    tool: 'prepare_run',
    maxOpen: '150',
    maxLeverage: '1',
    dailyLoss: '5',
    totalLoss: '10',
    ordersPerMinute: 2,
    until: END,
  } as const,
  payment = { tool: 'prepare_payment', handle: 'river', amount: '8', asset: 'USDC', note: 'Dinner' } as const;
it.each<{ style: string; kept: Partial<AssistantJob> }>([
  { style: 'the payment last', kept: { proposals: [idea, limits, payment] } },
  { style: 'the payment first', kept: { proposals: [payment, idea, limits], testProgress: 'waiting_for_lab' } },
])('shows the same request, state and receipt whichever model asked: $style', ({ kept }) => {
  const now = Date.parse('2027-01-02T08:00:00.000Z'),
    job = partial<AssistantJob>({ id: ID, state: 'open', until: END, ...kept }),
    list = (...value: AloneRun[]) => ({ is: 'known' as const, at: now, value }),
    inbox = (...jobs: AssistantJob[]) => ({ is: 'known' as const, at: now, value: { jobs } }),
    told = (of: AssistantJob, ...runs: AloneRun[]) => lineOf(of, runState(of, list(...runs), now), now);
  expect(readJob(job, now)).toEqual({ state: 'draft', test: idea, limits, payment });
  const read = readJob(job, now);
  expect(allowsOf(read.test!, read.limits!)).toEqual([
    ['Allocation', '$200'],
    ['Order size', '$50'],
    ['Max open', '$150, up to 1×'],
    ['Loss limit', '$5 per day, $10 total'],
    ['Order rate', 'Max 2 per minute'],
  ]);
  // A request, a yes whose start nobody saw, a start that waits, one taken back before it traded, and a connection that ended.
  const waits = partial<AloneRun>({ id: ID, state: 'waiting', began: null, holds: [] });
  expect(told(job)).toBe('Automated trading request');
  expect(told({ ...job, reviewedTest: 'T' })).toBe('Trading status unknown');
  expect(told({ ...job, reviewedTest: 'T' }, waits)).toBe('Waiting for your wallet');
  expect(told({ ...job, reviewedTest: 'T' }, { ...waits, state: 'over' })).toContain('Ended without trades');
  expect(told({ ...job, state: 'ended', proposals: [] })).toBe('Disconnected');

  // The payment opens as exactly that, once. Withdrawn while it waits, it doesn't open.
  const item = partial<PayItem>({
    id: ID,
    kind: 'payment',
    way: 'out',
    state: 'arrived',
    final: true,
    once: 'river',
    amount: '8',
    note: 'Dinner',
  });
  expect(preparedOf(ID, inbox(job), [], now)).toEqual({ is: 'opens', of: payment });
  expect(preparedOf(ID, inbox(job), [item], now)).toEqual({ is: 'went' });
  expect(preparedOf(ID, inbox({ ...job, state: 'ended', proposals: [] }), [], now).is).toBe('stays');
  expect(paid(job, [item])).toBe(item);
  // One figure off is another request, and no receipt of this one.
  const altered = { ...job, proposals: job.proposals.map((p) => (p.tool === 'prepare_payment' ? { ...p, amount: '8.000001' } : p)) };
  expect(preparedOf(ID, inbox(altered), [], now)).not.toEqual({ is: 'opens', of: payment });
  expect(paid(altered, [item])).toBeNull();
});
