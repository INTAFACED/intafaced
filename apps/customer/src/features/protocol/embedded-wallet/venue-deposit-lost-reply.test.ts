import { describe, expect, it } from 'vitest';
import { testProviderClient } from './provider-client';
import { depositTransaction, readNonce, type ChainRead } from './venue-deposit';
import { embeddedWalletCopy } from './embedded-wallet-copy';
import type { VenueDepositRoute } from '../venue-wallet/venue-account-api';

const route: VenueDepositRoute = {
  chainId: 84532,
  token: '0x000000000000000000000000000000000000d011',
  tokenDecimals: 6,
  address: '0x00000000000000000000000000000000de905170',
  asset: 'USDC',
  minimum: '5',
  confirmations: 3,
  network: 'TEST chain',
  warning: null,
};
const owner = '0x1111111111111111111111111111111111111111';

describe('bug hunt: made wallet deposit to the venue, reply lost', () => {
  it('a deposit the provider sent but whose answer was lost is not sent a second time on the next press', async () => {
    // The TEST provider broadcasts the transaction, then the answer never reaches the browser (dropped connection).
    const broadcast: unknown[] = [];
    let pendingNonce = 7;
    const post = async (path: string, body: unknown) => {
      if (path === 'challenge') return { status: 200, body: { challenge: 'c', allowCredentials: ['k'] } };
      if (path === 'sendtx') {
        broadcast.push((body as { payload: { transaction: unknown } }).payload.transaction);
        pendingNonce += 1;
        return null; // the reply is lost
      }
      if (path === 'rpc') return { status: 200, body: { result: `0x${pendingNonce.toString(16)}` } };
      return null;
    };
    const client = testProviderClient({ post, assert: async () => ({ ok: true as const, data: {} as never }) });
    const read: ChainRead = (method, params) => client.read(method, params, route.chainId);

    // One press of Deposit, as VenueDeposit.tsx `deposit()` does it (lines 113-121).
    const press = async () => {
      const nonce = await readNonce(read, owner);
      return client.sendTransaction('w1', depositTransaction(route, owner, 25_000_000n, nonce!));
    };
    const first = await press();
    expect(first).toEqual({ ok: false, failure: 'down' });
    // What the person reads for 'down' (clientRefusal in EmbeddedWalletRoom.tsx):
    const words = embeddedWalletCopy.forLocale('en').t('downBody', { provider: 'TEST provider' });
    // They are told nothing was sent and to try again...
    expect(words).not.toMatch(/Nothing was made, signed or sent/);
    // ...and trying again sends a second 25 USDC transfer to the venue's bridge.
    await press();
    expect(broadcast).toHaveLength(1);
  });
});

describe('#13163 a send whose answer was lost', () => {
  /** A TEST provider over a pretend chain: `lose` drops the next sendtx answers after it broadcasts. */
  function stack(opts: { pendingNonce: number }) {
    const broadcast: { nonce: number }[] = [];
    const state = { pendingNonce: opts.pendingNonce, lose: 0, challengeDown: false, passkeyFails: false, refuse: 0 as 0 | 422 | 429 };
    const byNonce = new Map<number, string>();
    const post = async (path: string, body: unknown) => {
      if (path === 'challenge')
        return state.challengeDown ? { status: 502, body: {} } : { status: 200, body: { challenge: 'c', allowCredentials: ['k'] } };
      if (path === 'sendtx') {
        const tx = (body as { payload: { transaction: { nonce: number } } }).payload.transaction;
        if (state.refuse) return { status: state.refuse, body: { error: 'x' } };
        // One transaction per nonce, as the provider sends it: the same nonce again answers the hash already sent.
        if (!byNonce.has(tx.nonce)) {
          broadcast.push(tx);
          byNonce.set(tx.nonce, `0x${'ab'.repeat(31)}${tx.nonce.toString(16).padStart(2, '0')}`);
          state.pendingNonce = Math.max(state.pendingNonce, tx.nonce + 1);
        }
        if (state.lose > 0) {
          state.lose -= 1;
          return null;
        }
        return { status: 200, body: { hash: byNonce.get(tx.nonce) } };
      }
      if (path === 'rpc') return { status: 200, body: { result: `0x${state.pendingNonce.toString(16)}` } };
      return null;
    };
    const client = testProviderClient({
      post,
      assert: async () =>
        state.passkeyFails ? { ok: false as const, failure: 'passkey' as const } : { ok: true as const, data: {} as never },
    });
    const read: ChainRead = (method, params) => client.read(method, params, route.chainId);
    const press = async (nonce?: number) =>
      client.sendTransaction('w1', depositTransaction(route, owner, 25_000_000n, nonce ?? (await readNonce(read, owner))!));
    return { client, broadcast, state, press };
  }

  it('the next press is refused in doubt, sending nothing, and the press after that is the person’s to make', async () => {
    const s = stack({ pendingNonce: 7 });
    s.state.lose = 1;
    expect(await s.press()).toEqual({ ok: false, failure: 'down' });
    expect(await s.press()).toEqual({ ok: false, failure: 'in_doubt', nothingSent: true });
    expect(s.broadcast.map((t) => t.nonce)).toEqual([7]);
    // Told, the person may send another deposit: it goes out at the next nonce.
    expect((await s.press()).ok).toBe(true);
    expect(s.broadcast.map((t) => t.nonce)).toEqual([7, 8]);
  });

  it('a press again at the same nonce (the chain had not seen it) can only ever be the one transfer', async () => {
    const s = stack({ pendingNonce: 7 });
    s.state.lose = 1;
    expect(await s.press()).toEqual({ ok: false, failure: 'down' });
    // The node's pending count has not moved yet: the retry is at nonce 7, and the provider answers the hash it sent.
    const again = await s.press(7);
    expect(again.ok && again.data.hash.endsWith('07')).toBe(true);
    expect(s.broadcast.map((t) => t.nonce)).toEqual([7]);
    // Settled by that answer: a later deposit goes out normally.
    expect((await s.press()).ok).toBe(true);
    expect(s.broadcast.map((t) => t.nonce)).toEqual([7, 8]);
  });

  it('a retry that does not reach the provider keeps the earlier send in doubt', async () => {
    const s = stack({ pendingNonce: 7 });
    s.state.lose = 1;
    await s.press();
    s.state.challengeDown = true;
    expect(await s.press(7)).toEqual({ ok: false, failure: 'down', nothingSent: true });
    s.state.challengeDown = false;
    s.state.passkeyFails = true;
    expect(await s.press(7)).toEqual({ ok: false, failure: 'passkey' });
    s.state.passkeyFails = false;
    s.state.refuse = 429;
    expect(await s.press(7)).toEqual({ ok: false, failure: 'busy' });
    s.state.refuse = 0;
    // Still held: a send at the moved nonce is refused, nothing broadcast.
    expect(await s.press()).toEqual({ ok: false, failure: 'in_doubt', nothingSent: true });
    expect(s.broadcast).toHaveLength(1);
  });

  it('a chain refusal of the retry at the held nonce is not said to mean nothing went out', async () => {
    const s = stack({ pendingNonce: 7 });
    s.state.lose = 1;
    await s.press();
    s.state.refuse = 422;
    expect(await s.press(7)).toEqual({ ok: false, failure: 'in_doubt', nothingSent: true });
    // With nothing in doubt, a chain refusal is the plain one.
    expect(await s.press()).toEqual({ ok: false, failure: 'chain' });
  });

  it('a lost answer again keeps the attempt; the provider down before the passkey says nothing was sent', async () => {
    const s = stack({ pendingNonce: 7 });
    s.state.lose = 2;
    expect(await s.press()).toEqual({ ok: false, failure: 'down' });
    expect(await s.press(7)).toEqual({ ok: false, failure: 'down' });
    expect(await s.press()).toEqual({ ok: false, failure: 'in_doubt', nothingSent: true });
    const fresh = stack({ pendingNonce: 3 });
    fresh.state.challengeDown = true;
    expect(await fresh.press()).toEqual({ ok: false, failure: 'down', nothingSent: true });
    expect(fresh.broadcast).toEqual([]);
    fresh.state.challengeDown = false;
    expect((await fresh.press()).ok).toBe(true);
  });

  it('the words: not known after the passkey, nothing sent before it, and the earlier one in doubt', () => {
    const t = embeddedWalletCopy.forLocale('en').t;
    expect(t('downBody', { provider: 'TEST provider' })).toContain('is not known');
    expect(t('downNothingBody', { provider: 'TEST provider' })).toBe(
      'TEST provider is not answering. Nothing was made, signed or sent. Try again in a moment.',
    );
    expect(t('inDoubtBody')).toContain('Nothing more was sent');
  });
});
