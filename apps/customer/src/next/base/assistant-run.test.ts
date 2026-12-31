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
