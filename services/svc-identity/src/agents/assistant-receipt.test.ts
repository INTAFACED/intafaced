import { expect, it } from 'vitest';
import { assistantCall } from '@intafaced/contracts/identity-assistant-procedures';
import { readReceipt } from './assistant-receipt.js';

const id = '52a39e5e-45f0-4a08-84d3-184d43e12345';
const proposal = { tool: 'prepare_payment', handle: 'river', amount: '8', asset: 'USDC', note: 'Dinner' } as const;
const payment = {
  id,
  kind: 'send',
  state: 'paid',
  final: true,
  note: 'Dinner',
  from: { me: true },
  to: { me: false, handle: 'River', handleThen: null },
  amount: '8.000000',
  transaction: { hash: 'private' },
};
const read = (changes: object = {}, p: Parameters<typeof readReceipt>[0]['draft'] = proposal) =>
  readReceipt({ id, draft: p, base: 'http://pay.test', headers: { 'x-test': '1' } }, async (url) => {
    expect(String(url)).toBe('http://pay.test/v1/payments/' + id);
    return Response.json({ ...payment, ...changes });
  });
it('allows one line of purpose on a payment and no invented receipt', () => {
  expect(assistantCall.safeParse(proposal).success).toBe(true);
  for (const change of [{ note: 'a\nb' }, { note: 'a\u202eb' }, { note: 'a'.repeat(201) }, { receipt: { id } }])
    expect(assistantCall.safeParse({ ...proposal, ...change }).success).toBe(false);
});
it('only shares the exact outgoing final payment, without the note, transaction, or other account details', async () => {
  expect(await read()).toEqual({ id, handle: 'river', asset: 'USDC', amount: '8', verifiedAt: expect.any(String) });
  for (const change of [
    { id: crypto.randomUUID() },
    { state: 'arrived' },
    { final: false },
    { kind: 'ask' },
    { from: { me: false } },
    { note: 'Lunch' },
    { amount: '8.000001' },
    { to: { me: false, handle: 'river', handleThen: 'other' } },
  ])
    expect(await read(change)).toBeNull();
  expect(await read({}, { ...proposal, membership: { code: 'abcdefghijkl', chat: 'telegram', every: 'month', freeDays: 0 } })).toBeNull();
});
