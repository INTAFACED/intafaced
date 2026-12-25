import { privateKeyToAccount } from 'viem/accounts';
import { recoverTypedDataAddress } from 'viem';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HeldKey } from '../../protocol/plain';
import { createVenueActions, SESSION_KEY_GONE, type Acting, type VenueActions } from './send-action';
import { planMemory } from './send-memory';
import type { SessionSigning } from './session-signer';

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
    say: (words: string) => words,
  };
  actions = createVenueActions(() => acting, planMemory({ holds: () => true, wroteDown: () => true, words: '' }));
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
});
