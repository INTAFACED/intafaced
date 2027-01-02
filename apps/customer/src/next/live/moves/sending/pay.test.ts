// Both wallets that we made for a person go the same way, and say what is true.
import { beforeEach, expect, it, vi } from 'vitest';
import type { ClientResult } from '../../../../features/protocol/embedded-wallet/provider-client';

const [SECOND, FIRST, THEIRS] = ['11', '22', '33'].map((n) => `0x${n.repeat(20)}`) as [string, string, string];
const now = vi.hoisted(() => ({
  made: null as unknown,
  sent: { ok: true, data: { hash: '0xab' } } as unknown,
  asked: [] as unknown[],
  ticketFor: () => {},
  /** Who writes the tickets, for each that was sent. */
  tickets: [] as unknown[],
  read: undefined as unknown,
  signed: vi.fn(async () => ({ status: 'failed', reason: 'wallet_error', message: 'no' })),
  open: null as unknown,
}));
vi.mock('../../services', () => ({
  api: { read: () => ({}) },
  made: { read: () => now.made },
  walletNow: { read: () => now.open ?? { connected: null, address: null, chainId: null } },
}));
vi.mock('../../wallet', () => ({ sign: now.signed }));
vi.mock('../../../../features/protocol/plain', () => ({
  createEmbeddedWalletApi: () => ({ read: async () => now.read, door: {}, ticketFor: now.ticketFor }),
  embeddedWalletClient: (provider: { id: string }, _wallet: unknown, ...ways: unknown[]) => ({
    sendTransaction: async (id: string, tx: unknown) => (
      now.asked.push([provider.id, id, tx]),
      now.tickets.push(ways[2]),
      now.sent as ClientResult<{ hash: string }>
    ),
  }),
}));
const { became, next, nodeFor, pay, paysItself, waits } = await import('./pay');
const CALL = { to: THEIRS, data: '0x', value: '0x1', chainId: 11155111 };

beforeEach(() => {
  now.asked.length = 0;
  now.signed.mockClear();
  now.open = null;
  now.made = {
    provider: { id: 'test' },
    wallet: { address: SECOND, providerWalletId: 'second' },
    first: { provider: { id: 'turnkey' }, wallet: { address: FIRST, providerWalletId: 'first' } },
  };
});

it('the first one too is asked itself, by the service that keeps it', async () => {
  expect([SECOND, FIRST, THEIRS].map(paysItself)).toEqual([true, true, false]);
  expect(await pay(CALL, FIRST.toUpperCase().replace('0X', '0x'), 3)).toEqual({ is: 'sent', hash: '0xab' });
  expect(await pay(CALL, SECOND, 4)).toEqual({ is: 'sent', hash: '0xab' });
  expect(now.asked).toEqual([
    ['turnkey', 'first', { ...CALL, nonce: 3 }],
    ['test', 'second', { ...CALL, nonce: 4 }],
  ]);
  // Catches: a wallet without a passkey that can't pay, because nobody writes a ticket for it.
  expect(now.tickets).toEqual([now.ticketFor, now.ticketFor]);
  expect(now.signed).not.toHaveBeenCalled();
  expect(await pay(CALL, THEIRS, 5)).toEqual({ is: 'lost' });
  expect(now.signed).toHaveBeenCalledTimes(1);
});

// Catches: "we don't know" about something that surely wasn't sent, and "nothing left" about something that may be out.
it('says that nothing left only when that is certain', async () => {
  now.sent = { ok: false, failure: 'fee', nothingSent: true };
  expect(await pay(CALL, FIRST, 0)).toMatchObject({ is: 'no', refused: 'wallet.fee', words: expect.stringContaining('Nothing was sent.') });
  now.sent = { ok: false, failure: 'down' };
  expect(await pay(CALL, FIRST, 0)).toEqual({ is: 'lost' });
  const since = Date.now();
  now.sent = { ok: false, failure: 'in_doubt', nothingSent: true, waits: { to: THEIRS, since, until: since + 300_000 } };
  expect(await pay(CALL, FIRST, 0)).toMatchObject({
    refused: 'wallet.in_doubt',
    words: expect.stringMatching(/^Your transaction to 0x3333…3333 .* until \d\d:\d\d\.$/),
  });
});

// Catches: one that would go out instead of another, without a word of it before the press that does it.
it('what the person has to know before they press again goes along with an answer that is missing', async () => {
  now.sent = { ok: false, failure: 'down', waits: { to: THEIRS, since: 0, until: 300_000, instead: true } };
  expect(await pay(CALL, FIRST, 0)).toEqual({
    is: 'lost',
    words: expect.stringMatching(
      /^Your transaction to 0x3333…3333 .*Press again to replace it with this one: only one of the two can go through\.$/,
    ),
  });
});

// Catches: "nothing left" about one that was sent, and a payment that asks for good about one that can't come any more.
it('one that was sent and whose place another one took is over, and nobody says that nothing left', async () => {
  now.sent = { ok: false, failure: 'replaced', neverComes: true };
  const over = await pay(CALL, FIRST, 0);
  expect(over).toMatchObject({
    is: 'no',
    refused: 'wallet.replaced',
    words: expect.stringMatching(/Replaced by another transaction from your wallet, so it can’t/),
  });
  expect(over).not.toMatchObject({ words: expect.stringMatching(/left|sent/) });
  now.sent = { ok: false, failure: 'replaced', nothingSent: true };
  expect(await pay(CALL, FIRST, 0)).toMatchObject({
    refused: 'wallet.replaced',
    words: expect.stringContaining('so it never went through.'),
  });
});

it('says what to do where the passkey isn’t', async () => {
  now.sent = { ok: false, failure: 'passkey', nothingSent: true };
  expect(await pay(CALL, FIRST, 0)).toMatchObject({
    is: 'no',
    words: expect.stringMatching(/Nothing was sent\. If it isn’t on this device, press again/),
  });
  expect(now.signed).not.toHaveBeenCalled();
});

it('nobody answered is another thing than nothing there', async () => {
  const node = nodeFor(FIRST, CALL.chainId)!;
  now.read = null;
  expect(await node('eth_getTransactionByHash', ['0x'])).toBeNull();
  now.read = undefined;
  expect(await node('eth_getTransactionByHash', ['0x'])).toBeUndefined();
  expect(nodeFor(THEIRS, CALL.chainId)).toBeNull();
});

// Catches: "the network knows of no such payment" about a wallet of ours, because our service doesn't say at this moment who signs for it, or hasn't yet.
it('a wallet that we made stays ours while nobody can say who signs for it', async () => {
  now.made = { provider: null, wallet: { address: SECOND, providerWalletId: 'second' }, first: null };
  now.read = '0x0';
  now.open = { connected: { provider: { request: async () => '0x0' } }, address: SECOND, chainId: CALL.chainId };
  expect(paysItself(SECOND)).toBe(true);
  expect(await pay(CALL, SECOND, 0)).toMatchObject({ is: 'no', refused: 'next.wallet_away' });
  expect(await became(CALL, SECOND, { nonce: 0 })).toMatchObject({ is: 'waits', hash: null });
  expect([await next(SECOND, CALL.chainId), await waits(SECOND, CALL.chainId, 0)]).toEqual([null, null]);
  now.open = { connected: { provider: { request: async () => '0x0' } }, address: THEIRS, chainId: CALL.chainId };
  expect(await became(CALL, THEIRS, { nonce: 0 }), 'one that they brought').toEqual({ is: 'unseen' });
  now.open = { connected: { provider: { request: async () => '0x0' } }, address: SECOND, chainId: CALL.chainId };
  // Nobody has said yet which wallet we made, so this can be it, and then only our service knows what waits.
  now.made = null;
  expect(await became(CALL, SECOND, { nonce: 0 })).toMatchObject({ is: 'waits', hash: null });
  expect(await waits(SECOND, CALL.chainId, 0)).toBeNull();
  expect(now.signed).not.toHaveBeenCalled();
});
