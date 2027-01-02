import { privateKeyToAccount } from 'viem/accounts';
import { recoverTypedDataAddress } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeldKey } from '../../protocol/plain';
import { createVenueActions, SESSION_KEY_GONE, type Acting, type VenueActions } from './send-action';
import { planMemory } from './send-memory';
import { NOT_WHAT_WAS_ASKED, type SessionSigning } from './session-signer';
import type { OrderIntent } from '../venue-api';

const OWNER = '0x1111111111111111111111111111111111111111';
const PRIVATE = `0x${'ab'.repeat(32)}` as const;
const AGENT = privateKeyToAccount(PRIVATE).address.toLowerCase();
const live: HeldKey = { address: AGENT, privateKey: PRIVATE, nextTicket: 1, pendingOrder: null };

const typedData = {
  domain: { name: 'Exchange', version: '1', chainId: 1337, verifyingContract: `0x${'0'.repeat(40)}` },
  types: {
    Agent: [
      { name: 'source', type: 'string' },
      { name: 'connectionId', type: 'bytes32' },
    ],
  },
  primaryType: 'Agent',
  message: { source: 'b', connectionId: `0x${'ef'.repeat(32)}` },
};
const answer = (actionKey: string, signer: { role: string; address: string }, over: Record<string, unknown> = {}) => ({
  ok: true,
  data: {
    actionKey,
    prepared: { venueId: 'hl', signer, nonce: '7', venueClientOrderId: '0xcloid', typedData, digest: `0x${'cd'.repeat(32)}` },
    reused: false,
    signed: false,
    lastOutcome: null,
    ...over,
  },
});
const accepted = { definite: true, accepted: true, venueRef: null, order: null, asOf: '2026-11-25T02:00:00.000Z' };

const venue = {
  prepare: vi.fn(async (input: { intent: { kind: string; clientOrderKey?: string }; signer: { role: string; address: string } }) =>
    answer(input.intent.clientOrderKey ?? 'k', input.signer),
  ),
  submit: vi.fn(async (_key: string, _signature: unknown) => ({ ok: true, data: { actionKey: 'k', outcome: accepted, readBack: null } })),
};
const sign = vi.fn(async () => ({ status: 'signed' as const, signature: '0xownersig' }));

/** The trading session as it stands now. An action reads it again while it runs. */
let session: SessionSigning | null;
let actions: VenueActions;

beforeEach(() => {
  venue.prepare.mockClear();
  venue.submit.mockClear();
  sign.mockClear();
  session = { tradesSignedBy: 'session_key', live };
  const acting: Acting = {
    owner: OWNER,
    venue: { ...venue, release: vi.fn() } as Acting['venue'],
    sign,
    connect: async () => ({ ok: true }),
    session: () => session,
    on: { venueId: 'practice', test: true },
    say: (words: string) => words,
  };
  actions = createVenueActions(() => acting, planMemory({ holds: () => true, wroteDown: () => true, words: '' }));
});

/** In a frozen account, where the exchange takes no close from a wallet itself: our service holds the key, and this browser has none. */
describe('a close that our service signs', () => {
  const CLOSER = `0x${'0c'.repeat(20)}`;
  const close = (key: string): OrderIntent => ({ ...order(key), side: 'sell', type: 'market', timeInForce: 'IOC', reduceOnly: true });
  const closing = vi.fn<NonNullable<Acting['closing']>>();
  const acting = (): Acting => ({
    owner: OWNER,
    venue: { ...venue, release: vi.fn() } as Acting['venue'],
    sign,
    connect: async () => ({ ok: true }),
    session: () => session,
    closing,
    on: { venueId: 'hl', test: true },
    say: (words: string) => words,
  });
  beforeEach(() => {
    session = { tradesSignedBy: 'session_key', live: null, closesByWallet: true, serviceCloses: true };
    closing.mockReset().mockResolvedValue({ role: 'agent', address: CLOSER });
    actions = createVenueActions(acting, planMemory({ holds: () => true, wroteDown: () => true, words: '' }));
  });

  it('goes back to it unsigned, once, and a second try after a lost answer is the same one', async () => {
    venue.submit.mockResolvedValueOnce({ ok: false, reason: 'uncertain', message: 'lost' } as never);
    expect(await actions.run(close('close:s'))).toMatchObject({ kind: 'unknown' });
    expect(await actions.resend(close('close:s'))).toMatchObject({ kind: 'outcome' });
    const unsigned = ['close:s', { digest: `0x${'cd'.repeat(32)}`, signature: '0x', signedBy: CLOSER }];
    expect(venue.submit.mock.calls).toEqual([unsigned, unsigned]);
    expect(venue.prepare.mock.calls.map(([{ signer }]) => signer.address)).toEqual([CLOSER, CLOSER]);
    expect([sign, closing].map((one) => one.mock.calls.length)).toEqual([0, 1]);
  });
  it('is not sent when the wallet says no, and nothing but a close asks for that key', async () => {
    closing.mockResolvedValueOnce({ kind: 'rejected' });
    expect(await actions.run(close('close:no'))).toEqual({ kind: 'rejected' });
    expect(await actions.run(order('order:new'))).toMatchObject({ kind: 'refused', beforeWallet: true });
    expect([venue.prepare, venue.submit].map((one) => one.mock.calls.length)).toEqual([0, 0]);
    expect(closing).toHaveBeenCalledTimes(1);
  });
});

const order = (key: string) =>
  ({
    kind: 'place_order',
    symbol: 'BTC-PERP',
    side: 'buy',
    type: 'limit',
    amount: '0.001',
    price: '1000',
    timeInForce: 'GTC',
    reduceOnly: false,
    clientOrderKey: key,
    builderFee: null,
  }) as const;

describe('a close that the wallet signs by itself', () => {
  const close = (key: string, over: Partial<OrderIntent> = {}): OrderIntent => ({
    ...order(key),
    side: 'sell',
    type: 'market',
    timeInForce: 'IOC',
    reduceOnly: true,
    ...over,
  });
  const field = (names: string) => names.split(',').map((name) => ({ name, type: 'string' }));
  /** What the practice exchange gives the wallet to sign for an order. `over`: what a service says that means something else. */
  const asks = (intent: object, over: object = {}) => ({
    domain: { name: 'INTAFACED Practice', version: '1', chainId: 421_614 },
    types: { Action: field('venue,owner,subAccount,signer,signerRole,kind,payload,nonce') },
    primaryType: 'Action',
    message: {
      venue: 'practice',
      owner: OWNER,
      subAccount: '',
      signer: OWNER,
      signerRole: 'owner',
      kind: 'place_order',
      payload: JSON.stringify({ ...intent, expiresAfter: '1798700000000', ...over }),
      nonce: '7',
    },
  });
  const gives = (over: object = {}) =>
    venue.prepare.mockImplementationOnce(async (input) => {
      const given = answer(input.intent.clientOrderKey ?? 'k', input.signer);
      Object.assign(given.data.prepared, { venueId: 'practice', typedData: asks(input.intent, over) });
      return given;
    });
  beforeEach(() => {
    session = { tradesSignedBy: 'session_key', live: null, closesByWallet: true };
  });

  // Catches: somebody in a frozen account who is asked for a trading key that the freeze refuses them.
  it('goes without any key, once, and a second try after a lost answer is the same signature', async () => {
    gives();
    venue.submit.mockResolvedValueOnce({ ok: false, reason: 'uncertain', message: 'lost' } as never);
    expect(await actions.run(close('close:a'), { venueId: 'practice' })).toMatchObject({ kind: 'unknown' });
    expect(venue.prepare.mock.calls[0]![0].signer).toEqual({ role: 'owner', address: OWNER });
    gives();
    await actions.resend(close('close:a'));
    expect(venue.submit.mock.calls.map((one) => one[1])).toEqual([venue.submit.mock.calls[0]![1], venue.submit.mock.calls[0]![1]]);
    expect(sign).toHaveBeenCalledTimes(1);
  });
  // Catches: a wallet that signs whatever our service hands it under the name of a close.
  it.each([
    ['may open a trade', { reduceOnly: false }],
    ['is for more', { amount: '0.002' }],
    ['is the other side', { side: 'buy' }],
    ['is another market', { symbol: 'ETH-PERP' }],
    ['may close at a worse price', { price: '1' }],
    ['is another order', { clientOrderKey: 'close:else' }],
  ])('isn’t signed when what comes back %s', async (_, over) => {
    gives(over);
    expect(await actions.run(close('close:b'), { venueId: 'practice' })).toMatchObject({ kind: 'refused' });
    expect([sign.mock.calls.length, venue.submit.mock.calls.length]).toEqual([0, 0]);
  });
  // Catches: an order that somebody takes back in a frozen account and that stays, or one that goes with it although nobody named it.
  it('and so does an order that is taken back, exactly the ones that were reviewed', async () => {
    const one = { symbol: 'BTC-PERP', venueClientOrderId: `0x${'1'.repeat(32)}` };
    const back = { kind: 'cancel_orders' as const, orders: [one] };
    const gives = (orders: readonly object[]) =>
      venue.prepare.mockImplementationOnce(async (input) => {
        const given = answer('cancel:1', input.signer);
        const typedData = asks({ ...back, orders });
        Object.assign(typedData.message, { kind: 'cancel_orders' });
        Object.assign(given.data.prepared, { venueId: 'practice', typedData });
        return given;
      });
    gives([one, { ...one, venueClientOrderId: `0x${'2'.repeat(32)}` }]);
    expect(await actions.run(back, { actionKey: 'cancel:1', venueId: 'practice' })).toMatchObject({ kind: 'refused' });
    expect([sign.mock.calls.length, venue.submit.mock.calls.length]).toEqual([0, 0]);
    gives([one]);
    expect(await actions.run(back, { actionKey: 'cancel:2', venueId: 'practice' })).toMatchObject({ kind: 'outcome' });
    expect(venue.prepare.mock.calls.at(-1)![0].signer).toEqual({ role: 'owner', address: OWNER });
    expect(sign).toHaveBeenCalledTimes(1);
  });
  // Catches: an order that opens, or a stop, that goes out with the wallet's name because closes may.
  it('is the only one: any other order still needs a trading key', async () => {
    const trigger = { price: '900', source: 'mark', role: 'stop_loss' } as const;
    for (const other of [
      order('order:o'),
      close('close:g', { timeInForce: 'GTC' }),
      close('close:t', { trigger }),
      close('o', { reduceOnly: false }),
    ])
      expect(await actions.run(other)).toMatchObject({ kind: 'refused' });
    expect(venue.prepare).not.toHaveBeenCalled();
  });
});

describe('the desk signs with a live trading session key', () => {
  it('an order is prepared for the key, signed by it here with no wallet prompt, and its bytes recover to the key', async () => {
    const result = await actions.run(order('order:a'));
    expect(result).toMatchObject({ kind: 'outcome' });
    expect(venue.prepare.mock.calls[0]![0]).toMatchObject({ owner: OWNER, signer: { role: 'agent', address: AGENT } });
    expect(sign).not.toHaveBeenCalled();
    const signature = venue.submit.mock.calls[0]![1] as { signature: `0x${string}`; signedBy: string };
    expect(signature.signedBy).toBe(AGENT);
    const recovered = await recoverTypedDataAddress({
      ...typedData,
      signature: signature.signature,
    } as Parameters<typeof recoverTypedDataAddress>[0]);
    expect(recovered.toLowerCase()).toBe(AGENT);
  });

  it('a resend after an answer that was not definite is the same bytes under the same signer, never a new signature', async () => {
    venue.submit.mockResolvedValueOnce({ ok: false, reason: 'uncertain', message: 'lost' } as never);
    const first = await actions.run(order('order:f'));
    expect(first).toMatchObject({ kind: 'unknown' });
    const firstBytes = venue.submit.mock.calls[0]![1];
    await actions.resend(order('order:f'));
    expect(venue.prepare.mock.calls[1]![0].signer).toEqual({ role: 'agent', address: AGENT });
    expect(venue.submit.mock.calls[1]![1]).toEqual(firstBytes);
    expect(sign).not.toHaveBeenCalled();
  });

  it('a cancel whose answer was lost says that it was a cancel; the next press, a new try at the door, is signed and sent (#13511)', async () => {
    const cancel = { kind: 'cancel_order', symbol: 'BTC-PERP', clientOrderKey: 'order:sl' } as const;
    venue.prepare.mockImplementationOnce(async (input) => answer('cancel:order:sl', input.signer));
    venue.submit.mockResolvedValueOnce({ ok: false, reason: 'uncertain', message: 'lost' } as never);
    const first = await actions.run(cancel);
    expect(first).toMatchObject({ kind: 'unknown', cancel: true });
    venue.prepare.mockImplementationOnce(async (input) => answer('cancel:order:sl:retry:2', input.signer));
    const second = await actions.run(cancel);
    expect(second).toMatchObject({ kind: 'outcome', outcome: { accepted: true } });
    expect(venue.submit.mock.calls.map((c) => c[0])).toEqual(['cancel:order:sl', 'cancel:order:sl:retry:2']);
    venue.submit.mockResolvedValueOnce({ ok: false, reason: 'uncertain', message: 'lost' } as never);
    const placed = await actions.run(order('order:h'));
    expect(placed).toEqual({ kind: 'unknown', clientOrderId: '0xcloid', nonce: '7' });
  });

  it('a stored agent action whose key is no longer this tab’s live key is not signed', async () => {
    let release: () => void = () => {};
    venue.prepare.mockImplementationOnce(
      (input) =>
        new Promise((resolve) => {
          release = () => resolve(answer(input.intent.clientOrderKey ?? 'k', input.signer));
        }) as never,
    );
    const pending = actions.run(order('order:g'));
    await vi.waitFor(() => expect(venue.prepare).toHaveBeenCalled());
    session = { tradesSignedBy: 'session_key', live: null };
    release();
    expect(await pending).toMatchObject({ kind: 'refused', code: SESSION_KEY_GONE, beforeWallet: true });
    expect(venue.submit).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });

  const practice = {
    domain: { name: 'INTAFACED Practice', version: '1', chainId: 1_337_000 },
    types: {
      Action: ['venue', 'owner', 'subAccount', 'signer', 'signerRole', 'kind', 'payload', 'nonce'].map((name) => ({
        name,
        type: 'string',
      })),
    },
    primaryType: 'Action',
    message: {
      venue: 'practice',
      owner: OWNER,
      subAccount: '',
      signer: AGENT,
      signerRole: 'agent',
      kind: 'place_order',
      payload: '{"kind":"place_order"}',
      nonce: '7',
    },
  };
  const handed = async (key: string, typed: unknown) => {
    venue.prepare.mockImplementationOnce(async (input) => {
      const given = answer(key, input.signer);
      return { ...given, data: { ...given.data, prepared: { ...given.data.prepared, typedData: typed } } } as never;
    });
    return actions.run(order(key));
  };

  it('signs the trading message of the practice exchange too', async () => {
    expect(await handed('order:p', practice)).toMatchObject({ kind: 'outcome' });
  });

  it.each([
    [
      'a dollar token’s permission',
      {
        domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: `0x${'a0'.repeat(20)}` },
        types: { Permit: [{ name: 'value', type: 'uint256' }] },
        primaryType: 'Permit',
        message: { value: '1' },
      },
    ],
    ['another network’s trade', { ...typedData, message: { ...typedData.message, source: 'a' } }],
    ['another chain', { ...typedData, domain: { ...typedData.domain, chainId: 1 } }],
    ['a field nobody declared', { ...typedData, message: { ...typedData.message, more: '1' } }],
    ['another exchange', { ...practice, message: { ...practice.message, venue: 'other' } }],
    ['another owner', { ...practice, message: { ...practice.message, owner: `0x${'22'.repeat(20)}` } }],
    ['what the wallet itself has to sign', { ...practice, message: { ...practice.message, signerRole: 'owner' } }],
  ])('never signs %s', async (_, typed) => {
    expect(await handed('order:n', typed)).toMatchObject({ kind: 'refused', code: NOT_WHAT_WAS_ASKED, beforeWallet: true });
    expect(venue.submit).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
  });
});
