import { expect, it, vi } from 'vitest';
import type { ApiClient } from '../../../../shared/api';
import { readPayHistory } from './index.ts';

const address = '0x' + 'a'.repeat(40);
const at = '2026-03-01T00:00:00Z';
const here = {
  state: 'here',
  lent: false,
  from: null,
  closed: [{ symbol: 'BTC', trade: { openedAt: at }, result: '15', closedAt: at }],
  fills: [],
};
const apiOf = (call: Pick<ApiClient, 'call'>['call']) => ({ call });
const found = { steady: true, address, positions: [] };
const reading = { state: 'done', id: 'one', found };
it('reads only the requested public address and asks for the same reading once', async () => {
  const call = vi
    .fn()
    .mockResolvedValueOnce({ ok: true, data: { reading } })
    .mockResolvedValueOnce({ ok: true, data: { before: here } });
  const past = await readPayHistory(apiOf(call), address, new AbortController().signal);
  expect(past?.trades[0]?.result).toBe('15');
  expect(call.mock.calls.map((c) => c[0].name)).toEqual(['trade.accountLook.read', 'trade.accountLook.before']);
  const visitor = call.mock.calls[0]![1].visitor;
  expect(call.mock.calls[1]![1]).toEqual({ visitor, reading: 'one' });
});
it('rejects unrelated readings and never sends arbitrary pasted text', async () => {
  const call = vi
    .fn()
    .mockResolvedValue({ ok: true, data: { reading: { ...reading, found: { ...found, address: '0x' + 'b'.repeat(40) } } } });
  const signal = new AbortController().signal;
  expect(await readPayHistory(apiOf(call), 'unrelated', signal)).toBeNull();
  expect(call).not.toHaveBeenCalled();
  expect(await readPayHistory(apiOf(call), address, signal)).toBeNull();
  expect(call).toHaveBeenCalledTimes(1);
});
