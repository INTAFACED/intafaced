import { describe, expect, it } from 'vitest';
import { walletOf } from './leaving';
import { LOST } from './nothing-sent';
import type { WalletTransaction } from './provider-client';
import { SENDS_IN_DOUBT, testProviderClient } from './test-provider-client';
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
    const broadcast: WalletTransaction[] = [];
    const state = { pendingNonce: opts.pendingNonce, lose: 0, challengeDown: false, passkeyFails: false, refuse: 0 as 0 | 422 | 429 };
    const byNonce = new Map<number, string>();
    const post = async (path: string, body: unknown) => {
      if (path === 'challenge')
        return state.challengeDown ? { status: 502, body: {} } : { status: 200, body: { challenge: 'c', allowCredentials: ['k'] } };
      if (path === 'sendtx') {
        const tx = (body as { payload: { transaction: WalletTransaction } }).payload.transaction;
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
      if (path === 'handedin')
        return state.challengeDown
          ? { status: 502, body: {} }
          : { status: 200, body: { walletId: 'w1', handed: broadcast.map((tx) => ({ ...tx, hash: byNonce.get(tx.nonce) })) } };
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
    return { client, broadcast, state, press, post };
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
    expect(await s.press(7)).toEqual(LOST);
    s.state.challengeDown = false;
    s.state.passkeyFails = true;
    expect(await s.press(7)).toEqual(LOST);
    s.state.passkeyFails = false;
    s.state.refuse = 429;
    expect(await s.press(7)).toEqual(LOST);
    s.state.refuse = 0;
    expect(await s.press()).toEqual({ ok: false, failure: 'in_doubt', nothingSent: true });
    expect(s.broadcast).toHaveLength(1);
  });

  it('a chain refusal of the retry at the held nonce is not said to mean nothing went out', async () => {
    const s = stack({ pendingNonce: 7 });
    s.state.lose = 1;
    await s.press();
    s.state.refuse = 422;
    expect(await s.press(7)).toEqual(LOST);
    expect(await s.press()).toEqual({ ok: false, failure: 'in_doubt', nothingSent: true });
    expect(await s.press()).toEqual({ ok: false, failure: 'chain', nothingSent: true });
  });

  // Catches: "nothing was sent" about what the phone sent, which is then paid a second time.
  it('what another tab or the phone sent is not called unsent here, and without the list of what went out nothing is', async () => {
    const s = stack({ pendingNonce: 7 });
    const here = testProviderClient({ post: s.post, assert: async () => ({ ok: false, failure: 'passkey' }) });
    expect(await s.press(7)).toMatchObject({ ok: true });
    const [tx] = s.broadcast;
    expect(await here.sendTransaction('w1', tx!)).toEqual(LOST);
    expect(await here.sendTransaction('w1', { ...tx!, value: '0x1' }), 'another one of that number').toEqual({
      ok: false,
      failure: 'passkey',
      nothingSent: true,
    });
    s.state.challengeDown = true;
    expect(await here.sendTransaction('w1', { ...tx!, nonce: 8 })).toEqual(LOST);
  });

  // Catches: "nothing was sent" about one that is still on its way to the provider, so that its list hasn't got it yet.
  it('one that this page gave away is not called unsent before the provider has it', async () => {
    const s = stack({ pendingNonce: 7 });
    let isLate = true;
    const post: typeof s.post = async (path, body) => (path === 'sendtx' && isLate ? null : s.post(path, body));
    let isTurnedAway = false;
    const client = testProviderClient({
      post,
      assert: async () => (isTurnedAway ? { ok: false, failure: 'passkey' } : { ok: true, data: {} as never }),
    });
    const tx = { chainId: route.chainId, to: route.token, data: '0x', value: '0x0', nonce: 7 };
    expect(await client.sendTransaction('w1', tx)).toEqual(LOST);
    isLate = false;
    isTurnedAway = true;
    expect(await client.sendTransaction('w1', tx)).toEqual(LOST);
    expect(s.broadcast).toEqual([]);
  });

  // Catches: a payment of somebody who left that goes out while the next person is signed in, and their doubts kept for that one.
  it('a sign-out ends what is under way before its next step, and takes the doubts with it', async () => {
    for (const isBack of [false, true]) {
      const s = stack({ pendingNonce: 7 });
      const leave = () => (walletOf(null), walletOf(isBack ? 'alice' : 'bob'));
      walletOf('alice');
      const paths: string[] = [];
      const clientThat = (leavesAt: string) =>
        testProviderClient({
          inDoubt: SENDS_IN_DOUBT,
          post: async (path, body) => {
            paths.push(path);
            const said = await s.post(path, body);
            if (path === leavesAt) leave();
            return said;
          },
          assert: async () => {
            paths.push('passkey');
            if (leavesAt === 'passkey') leave();
            return { ok: true, data: {} as never };
          },
        });
      const tx = { chainId: route.chainId, to: route.token, data: '0x', value: '0x0', nonce: 7 };
      for (const at of ['challenge', 'passkey']) {
        paths.length = 0;
        expect(await clientThat(at).sendTransaction('w1', tx), at).toEqual(LOST);
        expect(paths.at(-1), 'no step comes after it').toBe(at);
        expect(s.broadcast).toEqual([]);
      }
      expect(await clientThat('challenge').signMessage('w1', 'x')).toEqual({ ok: false, failure: 'refused', nothingSent: true });
      SENDS_IN_DOUBT.set('w1:84532', 6);
      expect(await clientThat('handedin').sendTransaction('w1', tx), 'an answer for somebody else').toEqual(LOST);
      expect(SENDS_IN_DOUBT.size).toBe(0);
      expect(await clientThat('sendtx').sendTransaction('w1', tx), 'it went out, and nobody is told').toEqual(LOST);
      expect([s.broadcast.length, SENDS_IN_DOUBT.size]).toEqual([1, 0]);
    }
    walletOf(null);
  });
});
