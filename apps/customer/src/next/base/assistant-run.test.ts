import { expect, it } from 'vitest';
import { runState } from '../plug/rooms/ai.ts';
import type { AssistantJob } from '../plug/person.ts';
import type { AloneRun } from '../plug/alone.ts';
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
  const run = partial<AloneRun>({ id: 'J', state: 'running', made: { at: 1000, today: '0', total: '0', worth: '500' } });
  const before = { is: 'known' as const, at: 1000, value: [run] };
  const later = { ...before, at: 21000 };
  expect(runState(job, before, 21000)).toBe('unknown');
  expect(runState(job, later, 21000)).toBe('running');
  expect(later.value[0]?.made?.at).toBe(1000);
  expect(runState(job, { ...later, is: 'old' }, 21001)).toBe('unknown');
});
