import { describe, expect, it, vi } from 'vitest';
import type { ZodType } from 'zod';
import type { ApiClient } from '../shared/api';
import { createActivityFeed, withDeviceHandle, type ActivityFeed } from './activity';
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




  it('refuses a kind the record does not name instead of guessing a row for it', async () => {
    const { api } = fakeApi([{ ok: true, data: { items: [item('a', { kind: 'cashback_v2' })], nextCursor: null } }]);
    const stops: Array<() => void> = [];
    expect((await settled(createActivityFeed(api), stops)).status).toBe('error');
    stops.forEach((stop) => stop());
  });

  it('reads orderId when the server sends it, leaves it out when it does not, and refuses a null or empty one', async () => {
    const { api } = fakeApi([{ ok: true, data: { items: [item('a', { orderId: 'ord-1' }), item('b')], nextCursor: null } }]);
    const stops: Array<() => void> = [];
    expect(ready(await settled(createActivityFeed(api), stops)).items.map((row) => row.orderId)).toEqual(['ord-1', undefined]);
    for (const orderId of [null, '']) {
      const bad = fakeApi([{ ok: true, data: { items: [item('c', { orderId })], nextCursor: null } }]);
      expect((await settled(createActivityFeed(bad.api), stops)).status).toBe('error');
    }
    stops.forEach((stop) => stop());
  });
});

describe('naming the other person from what this device kept', () => {
  const out = { kind: 'transfer_out' as const, txId: 'tx-1', counterparty: null };
  const sent = [
    { ledgerTxId: 'tx-1', handle: 'maya_test' },
    { ledgerTxId: 'tx-2', handle: null },
  ];
  it('fills the handle on a payment this device sent, matched on the ledger transaction', () => {
    expect(withDeviceHandle(out, sent).counterparty).toEqual({ handle: 'maya_test' });
  });
  it('never overrides a name the bank gave', () => {
    const named = { ...out, counterparty: { handle: 'from_bank' } };
    expect(withDeviceHandle(named, sent)).toBe(named);
  });
  it('leaves a payment unnamed when the device has no record, or no handle, for it', () => {
    expect(withDeviceHandle({ ...out, txId: 'tx-9' }, sent).counterparty).toBeNull();
    expect(withDeviceHandle({ ...out, txId: 'tx-2' }, sent).counterparty).toBeNull();
  });
  it('only names payments sent, never money received', () => {
    expect(withDeviceHandle({ ...out, kind: 'transfer_in' as never }, sent).counterparty).toBeNull();
  });
});
