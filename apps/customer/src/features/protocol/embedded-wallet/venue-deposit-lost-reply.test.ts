import { describe, expect, it, vi } from 'vitest';
import * as viem from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { CHAIN, network, ourService, type Raw } from './owner-transaction.testkit';
import { testProviderClient } from './test-provider-client';
import { nextOf } from './what-became';
import { transferCalldata } from '../wallet/transfer';

const TOKEN = '0x000000000000000000000000000000000000d011';
const VENUE = '0x00000000000000000000000000000000de905170';
const LOST = { ok: false, failure: 'down' };
const MINUTE = 60_000;

/** A tester's wallet: what stands for its provider signs, after its passkey, and our service hands in. */
function tester() {
  const account = privateKeyToAccount(generatePrivateKey());
  const chain = network();
  const clock = { now: Date.UTC(2026, 11, 31, 6, 5) };
  const now = () => clock.now;
  const { service, door, handed, notes, rows, arrives } = ourService(chain, account.address, now);
  const state = {
    signsDown: false,
    passkeyFails: false,
    refuses: 0 as 0 | 403 | 429,
    at: undefined as ((step: string) => void) | undefined,
  };
  /** What was asked of the one that signs, and the passkey, in this order. */
  const steps: string[] = [];
  const step = (is: string) => {
    steps.push(is);
    state.at?.(is);
  };
  const post = async (path: string, body: unknown) => {
    const answer = async () => {
      if (state.signsDown) return { status: 502, body: {} };
      if (path === 'challenge') return { status: 200, body: { challenge: 'c', allowCredentials: ['k'] } };
      if (path === 'sign') return { status: 200, body: { signature: '0x1', address: account.address } };
      if (path !== 'signtx') return null;
      if (state.refuses) return { status: state.refuses, body: { error: 'x' } };
      const { unsigned } = (body as { payload: { unsigned: Raw } }).payload;
      return { status: 200, body: { signed: await account.signTransaction(viem.parseTransaction(unsigned)) } };
    };
    const said = await answer();
    step(path);
    return said;
  };
  /** A new one has nothing of what the last one had in memory. */
  const page = async () => {
    vi.resetModules();
    const [{ testProviderClient }, { walletOf }] = await Promise.all([import('./test-provider-client'), import('./leaving')]);
    const client = testProviderClient({
      wallet: { address: account.address, providerWalletId: 'w1' },
      read: chain.read,
      door,
      post,
      now,
      wait: async () => {},
      assert: async () => {
        step('passkey');
        return state.passkeyFails ? { ok: false, failure: 'passkey', nothingSent: true } : { ok: true, data: {} as never };
      },
    });
    const press = async (nonce?: number, value = '0x0') =>
      client.sendTransaction('w1', {
        chainId: CHAIN,
        to: TOKEN,
        data: transferCalldata(VENUE, 25_000_000n),
        value,
        nonce:
          nonce ??
          (await nextOf((method, params) => client.read(method as Parameters<typeof client.read>[0], params, CHAIN), account.address))!,
      });
    return { ...client, walletOf, press };
  };
  /** Our service hands it in, and neither it nor the network says so. */
  const loses = async (press: () => Promise<unknown>) => {
    chain.at.lies = 'nothing that anybody can read';
    service.does = 'takes';
    const { handIn } = door;
    door.handIn = async (...one) => (await handIn(...one), { is: 'unknown' });
    expect(await press()).toEqual(LOST);
    door.handIn = handIn;
    chain.at.lies = undefined;
  };
  const numbers = () => [...chain.ever].map((hash) => notes().find((one) => one.hash === hash)?.nonce);
  return { chain, clock, service, door, handed, notes, rows, arrives, state, steps, page, loses, numbers };
}

describe('#13163 a send whose answer was lost', () => {
  it('the next press hears that exactly this is out, sends nothing, and goes once the first one is in a block', async () => {
    const t = tester();
    const { press } = await t.page();
    await t.loses(press);
    expect(await press()).toMatchObject({ ok: false, failure: 'twice', nothingSent: true, waits: { to: TOKEN } });
    expect(t.numbers()).toEqual([0]);
    t.chain.mine();
    expect(await press()).toMatchObject({ ok: true });
    expect(t.numbers()).toEqual([0, 1]);
  });

  it('a press again at the same nonce can only ever be the one transfer', async () => {
    const t = tester();
    const { press } = await t.page();
    await t.loses(press);
    const hash = t.notes()[0]!.hash;
    // This page and one that remembers nothing.
    for (const again of [press, (await t.page()).press]) expect(await again(0)).toEqual({ ok: true, data: { hash } });
    expect([t.numbers(), t.steps.filter((is) => is === 'passkey').length]).toEqual([[0], 1]);
  });

  it('a retry that doesn’t reach the one that signs, or that it turns away, is not said to mean nothing went out', async () => {
    const t = tester();
    await t.loses((await t.page()).press);
    // The network has lost it, and may find it again.
    t.chain.forget();
    const { press } = await t.page();
    for (const fault of [{ signsDown: true }, { passkeyFails: true }, { refuses: 429 }, { refuses: 403 }] as const) {
      Object.assign(t.state, fault);
      expect(await press(0), JSON.stringify(fault)).toEqual(LOST);
      Object.assign(t.state, { signsDown: false, passkeyFails: false, refuses: 0 });
    }
    expect(await press(0, '0x1'), 'and another one waits for it').toMatchObject({ failure: 'in_doubt', nothingSent: true });
    expect(t.chain.ever.size).toBe(1);
  });

  // Catches: "nothing was sent" about what the phone sent, which is then paid a second time.
  it('what another tab or the phone sent is not called unsent here, and without our service nothing is', async () => {
    const t = tester();
    const phone = await t.page();
    expect(await phone.press()).toMatchObject({ ok: true });
    t.chain.forget();
    const here = await t.page();
    t.state.passkeyFails = true;
    expect(await here.press(0)).toEqual(LOST);
    t.service.away = true;
    expect(await here.press(1)).toEqual(LOST);
  });

  // Catches: "nothing was sent" about one that is still travelling to our service, and a wallet that has to wait for one that never got there.
  it('one that is still on its way is closed by the next press, and doesn’t go in when it gets there', async () => {
    const t = tester();
    const { handIn } = t.door;
    let arrives: () => ReturnType<typeof handIn> = () => Promise.reject(new Error('nothing was given'));
    t.door.handIn = async (...one) => ((arrives = () => handIn(...one)), { is: 'unknown' });
    expect(await (await t.page()).press()).toEqual(LOST);
    t.door.handIn = handIn;
    t.state.passkeyFails = true;
    expect(await (await t.page()).press(0)).toEqual({ ok: false, failure: 'passkey', nothingSent: true });
    expect(await arrives()).toEqual({ is: 'no', failure: 'in_doubt' });
    expect([t.chain.ever.size, t.notes(), t.rows().map(({ is }) => is)]).toEqual([0, [], ['closed', 'closed']]);
  });

  // Catches: a wallet that can't send any more, because a node turned down what it had under that number.
  it('what a node turned down holds up nothing', async () => {
    const t = tester();
    const { press } = await t.page();
    t.chain.at.has = 10n ** 14n;
    const { read } = t.chain;
    t.chain.read = async (method, ...more) => (method === 'eth_getBalance' ? '0xde0b6b3a7640000' : read(method, ...more));
    expect(await (await t.page()).press(0, '0x5af3107a4000')).toMatchObject({ ok: false, failure: 'chain', nothingSent: true });
    expect(await press(0)).toMatchObject({ ok: true });
  });

  // Catches: a wallet that says "we don't know yet" for good about one that can't come any more, or that says it was never sent.
  it('one whose number went to another for good is over, and nobody says that nothing was sent', async () => {
    const t = tester();
    await t.loses((await t.page()).press);
    t.chain.forget();
    t.clock.now += 6 * MINUTE;
    const { press } = await t.page();
    expect(await press(0, '0x1')).toMatchObject({ failure: 'in_doubt', waits: { instead: true } });
    expect(await press(0, '0x1')).toMatchObject({ ok: true });
    t.chain.mine();
    expect(await press(0), 'its block may still be replaced').toEqual({ ...LOST, look: expect.stringMatching(/^0x/) });
    for (let n = 0; n < 4; n += 1) t.chain.mine();
    expect(await press(0)).toEqual({ ok: false, failure: 'replaced', neverComes: true });
  });

  // Catches: a payment of somebody who left that goes out while the next person is signed in, and their doubts kept for that one.
  it('a sign-out ends what is under way before its next step', async () => {
    for (const isBack of [false, true]) {
      for (const at of ['challenge', 'passkey', 'signtx']) {
        const t = tester();
        const { press, walletOf } = await t.page();
        walletOf('alice');
        t.state.at = (step) => {
          if (step === at) void (walletOf(null), walletOf(isBack ? 'alice' : 'bob'));
        };
        expect(await press(), at).toEqual(LOST);
        expect(t.steps.at(-1), 'no step comes after it').toBe(at);
        expect(t.handed).toEqual([]);
      }
      const t = tester();
      const { signMessage, press, walletOf } = await t.page();
      const leaves = () => void (walletOf(null), walletOf(isBack ? 'alice' : 'bob'));
      walletOf('alice');
      t.state.at = leaves;
      expect(await signMessage('w1', 'x')).toEqual({ ok: false, failure: 'refused', nothingSent: true });
      t.state.at = (step) => step === 'sign' && leaves();
      expect(await signMessage('w1', 'x'), 'signed, and given to nobody').toMatchObject({ failure: 'refused' });
      t.state.at = undefined;
      const { handIn } = t.door;
      t.door.handIn = async (...one) => {
        const said = await handIn(...one);
        leaves();
        return said;
      };
      expect(await press(), 'it went in, and nobody is told').toEqual(LOST);
      expect(t.chain.ever.size).toBe(1);
    }
  });

  // Catches: "your wallet didn’t send it" to somebody who froze their account, and "the service didn’t answer", after which somebody asks whether it went.
  it('says that the account is frozen, that nobody could say, and that it takes a new sign-in, each in its own words', async () => {
    const answers = ['frozen', 'unanswered', 'sign in again', 'guardians'].map((why) => ({
      status: 409,
      body: { error: 'kept_back', why },
    }));
    const client = testProviderClient({ post: async () => answers.shift() ?? null, noPasskey: true, ticketFor: async () => 'for this' });
    for (const failure of ['frozen', 'freeze_unread', 'sign_in_again', 'refused'])
      expect(await client.signMessage('w1', 'x')).toEqual({ ok: false, failure, nothingSent: true });
  });
});
