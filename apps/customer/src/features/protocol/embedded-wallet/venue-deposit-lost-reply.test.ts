import { describe, expect, it } from 'vitest';
import { testProviderClient } from './provider-client';
import { readNonce, type ChainRead } from './venue-deposit';
import { transferCalldata } from '../wallet/transfer';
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

describe('#13163 a send whose answer was lost', () => {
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
      client.sendTransaction('w1', {
        chainId: route.chainId,
        to: route.token,
        data: transferCalldata(route.address, 25_000_000n),
        value: '0x0',
        nonce: nonce ?? (await readNonce(read, owner))!,
      });
    return { client, broadcast, state, press };
  }

  it('the next press is refused in doubt, sending nothing, and the press after that is the person’s to make', async () => {
    const s = stack({ pendingNonce: 7 });
    s.state.lose = 1;
    expect(await s.press()).toEqual({ ok: false, failure: 'down' });
    expect(await s.press()).toEqual({ ok: false, failure: 'in_doubt', nothingSent: true });
    expect(s.broadcast.map((t) => t.nonce)).toEqual([7]);
    expect((await s.press()).ok).toBe(true);
    expect(s.broadcast.map((t) => t.nonce)).toEqual([7, 8]);
  });

  it('a press again at the same nonce (the chain had not seen it) can only ever be the one transfer', async () => {
    const s = stack({ pendingNonce: 7 });
    s.state.lose = 1;
    expect(await s.press()).toEqual({ ok: false, failure: 'down' });
    const again = await s.press(7);
    expect(again.ok && again.data.hash.endsWith('07')).toBe(true);
    expect(s.broadcast.map((t) => t.nonce)).toEqual([7]);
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
    expect(await s.press()).toEqual({ ok: false, failure: 'in_doubt', nothingSent: true });
    expect(s.broadcast).toHaveLength(1);
  });

  it('a chain refusal of the retry at the held nonce is not said to mean nothing went out', async () => {
    const s = stack({ pendingNonce: 7 });
    s.state.lose = 1;
    await s.press();
    s.state.refuse = 422;
    expect(await s.press(7)).toEqual({ ok: false, failure: 'in_doubt', nothingSent: true });
    expect(await s.press()).toEqual({ ok: false, failure: 'chain' });
  });

  // Catches: "the network turned it down" about a payment that is out already, after which somebody pays it once more.
  it('says that the very same one went out before, and that nobody knows, each in its own words', async () => {
    const answers = [
      { status: 422, body: { error: 'already_waiting' } },
      { status: 422, body: { error: 'already_waiting', agoMs: 60_000 } },
      { status: 503, body: { error: 'not_known' } },
    ];
    const client = testProviderClient({ post: async () => answers.shift() ?? null, noPasskey: true, ticketFor: async () => 'for this' });
    const press = () => client.sendTransaction('w1', { chainId: route.chainId, to: route.token, data: '0x', value: '0x1', nonce: 0 });
    expect([await press(), await press(), await press()]).toEqual([
      { ok: false, failure: 'twice' },
      { ok: false, failure: 'twice', at: expect.closeTo(Date.now() - 60_000, -4) },
      { ok: false, failure: 'down' },
    ]);
  });

  // Catches: "your wallet didn’t send it" to somebody who froze their account, and "the service didn’t answer", after which somebody asks whether it went.
  it('says that the account is frozen, that nobody could say, and that it takes a new sign-in, each in its own words', async () => {
    const answers = ['frozen', 'unanswered', 'sign in again', 'guardians'].map((why) => ({
      status: 409,
      body: { error: 'kept_back', why },
    }));
    const client = testProviderClient({ post: async () => answers.shift() ?? null, noPasskey: true, ticketFor: async () => 'for this' });
    const press = () => client.sendTransaction('w1', { chainId: route.chainId, to: route.token, data: '0x', value: '0x1', nonce: 0 });
    expect([await press(), await press(), await press(), await press()]).toEqual([
      { ok: false, failure: 'frozen' },
      { ok: false, failure: 'freeze_unread' },
      { ok: false, failure: 'sign_in_again' },
      { ok: false, failure: 'refused' },
    ]);
  });
});
