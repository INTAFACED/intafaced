import { describe, expect, it, vi } from 'vitest';
import type { ZodType } from 'zod';
import type { ApiClient } from '../shared/api';
import { createActivityFeed, type ActivityFeed } from './activity';
import type { Loadable } from './types';

const item = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: 'deposit',
  direction: 'in',
  asset: 'USDT',
  amount: '10',
  postedAt: '2026-10-13T10:00:00.000Z',
  txId: `tx-${id}`,
  counterparty: null,
  spaceName: null,
  ...over,
});

type Answer = { ok: true; data: unknown } | { ok: false; reason: string; message: string; status?: number; code?: string };

function fakeApi(answers: Answer[]) {
  const calls: Array<{ module: string; procedure: string; input: unknown }> = [];
  const query = vi.fn(async (module: string, procedure: string, input: unknown, schema: ZodType) => {
    calls.push({ module, procedure, input });
    const answer = answers.shift() ?? { ok: false, reason: 'unreachable', message: 'no answer left' };
    if (!answer.ok) return answer;
    const parsed = schema.safeParse(answer.data);
    if (!parsed.success) return { ok: false, reason: 'invalid_response', message: parsed.error.message };
    return { ok: true, data: parsed.data };
  });
  const call = (
    record: { module: string; path: string; output: ZodType },
    input: unknown,
    opts?: { accept?: (data: unknown) => boolean },
  ) => query(record.module, record.path, input, opts?.accept ? record.output.refine(opts.accept) : record.output);
  return { api: { query, call } as unknown as ApiClient, calls };
}

async function settled(feed: ReturnType<typeof createActivityFeed>, unsubscribes: Array<() => void>) {
  unsubscribes.push(feed.subscribe(() => undefined));
  await vi.waitFor(() => expect(feed.getSnapshot().status).not.toBe('loading'));
  return feed.getSnapshot();
}
const ready = (snap: Loadable<ActivityFeed>) => {
  if (snap.status !== 'ready') throw new Error(`expected ready, got ${snap.status}`);
  return snap.data;
};

describe('createActivityFeed', () => {
  it('pages by cursor, appends, and skips a row it already has', async () => {
    const { api, calls } = fakeApi([
      { ok: true, data: { items: [item('a'), item('b')], nextCursor: 'c1' } },
      { ok: true, data: { items: [item('b'), item('c')], nextCursor: null } },
    ]);
    const stops: Array<() => void> = [];
    const feed = createActivityFeed(api, { assetId: 'BTC' });
    const first = ready(await settled(feed, stops));
    expect(first.hasMore).toBe(true);
    expect(first.pageStarts).toEqual([0]);
    first.loadMore();
    expect(ready(feed.getSnapshot()).loadingMore).toBe(true);
    await vi.waitFor(() => expect(ready(feed.getSnapshot()).items.length).toBe(3));
    const second = ready(feed.getSnapshot());
    expect(second.items.map((row) => row.id)).toEqual(['a', 'b', 'c']);
    expect(second.pageStarts).toEqual([0, 2]);
    expect(second.hasMore).toBe(false);
    expect(second.loadingMore).toBe(false);
    expect(calls.map((call) => call.input)).toEqual([
      { limit: 50, assetId: 'BTC' },
      { limit: 50, cursor: 'c1', assetId: 'BTC' },
    ]);
    stops.forEach((stop) => stop());
  });

  it('reads a typed refusal as refused and a dropped connection as an error that can retry', async () => {
    const refusedApi = fakeApi([{ ok: false, reason: 'forbidden', message: 'no', status: 403, code: 'denied.screening_fixture' }]);
    const stops: Array<() => void> = [];
    expect(await settled(createActivityFeed(refusedApi.api), stops)).toMatchObject({ status: 'refused', code: 'denied.screening_fixture' });

    const { api } = fakeApi([
      { ok: false, reason: 'unreachable', message: 'down', status: 502 },
      { ok: true, data: { items: [item('a')], nextCursor: null } },
    ]);
    const feed = createActivityFeed(api);
    const failed = await settled(feed, stops);
    expect(failed.status).toBe('error');
    if (failed.status === 'error') failed.retry();
    await vi.waitFor(() => expect(feed.getSnapshot().status).toBe('ready'));
    stops.forEach((stop) => stop());
  });

  it('refuses a kind the record does not name instead of guessing a row for it', async () => {
    const { api } = fakeApi([{ ok: true, data: { items: [item('a', { kind: 'cashback_v2' })], nextCursor: null } }]);
    const stops: Array<() => void> = [];
    expect((await settled(createActivityFeed(api), stops)).status).toBe('error');
    stops.forEach((stop) => stop());
  });
});
