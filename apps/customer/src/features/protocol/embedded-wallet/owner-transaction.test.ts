import { describe, expect, it, vi } from 'vitest';
import * as viem from 'viem';
import * as accounts from 'viem/accounts';
import { callWords } from '@intafaced/contracts/protocol-embedded-wallet';
import { standInOwnerProvider, standInPasskey } from '../../../../../../tooling/scripts/stand-in-owner-provider.mjs';
import { createApiClient } from '../../../shared/api';
import { embeddedProvider } from './embedded-provider';
import { createEmbeddedWalletApi } from './embedded-wallet-api';
import { waitsWords } from './owner-words';
import { CHAIN, hex, network, ourService, STOP, TO, type Raw } from './owner-transaction.testkit';
import { ownerProviderClient, type ClientResult, type NodeRead, type WalletTransaction } from './provider-client';

/** `clock`: it goes on only when a test says so. */
function person() {
  const passkey = standInPasskey();
  const provider = standInOwnerProvider({ viem, accounts });
  const key = accounts.generatePrivateKey();
  const wallet = provider.join({ ...passkey, privateKey: key });
  const chain = network();
  const clock = { now: Date.UTC(2026, 11, 31, 6, 5) };
  const now = () => clock.now;
  /** What happened, in this order. */
  const steps: string[] = [];
  const { service: ours, door, counted, handed, notes, rows, arrives } = ourService(chain, wallet.address, now);
  /** `does`: what our service does with what is handed in. Whoever opens or closes a press is answered, as long as it isn't away. */
  const service = {
    does: ours.does,
    get may() {
      return ours.may;
    },
    set may(may: typeof ours.may) {
      ours.may = may;
    },
    get away() {
      return ours.away;
    },
    set away(away: boolean) {
      ours.away = away;
    },
  };
  const ownHandIn = door.handIn;
  door.handIn = (...one) => {
    ours.does = service.does;
    const said = ownHandIn(...one);
    ours.does = 'takes';
    return said;
  };
  const faults: { passkey?: () => Promise<ClientResult<never> | undefined> | undefined; wait?: () => void } = {};
  const bodies: string[] = [];
  const requests: Array<{ url: string; init: { headers: Record<string, string>; body: string } }> = [];
  /** A new one is what a fresh page has: everything the last one had in memory is gone. */
  const page = async () => {
    vi.resetModules();
    const [fresh, { walletOf }] = await Promise.all([import('./provider-client'), import('./leaving')]);
    const client = fresh.ownerProviderClient({
      wallet,
      assert: async (challenge) => {
        steps.push('passkey');
        return (await faults.passkey?.()) ?? passkey.assert(challenge);
      },
      read: (...one) => chain.read(...one),
      door: {
        handedIn: (...one) => door.handedIn(...one),
        open: (...one) => door.open(...one),
        close: (...one) => door.close(...one),
        handIn: (...one) => door.handIn(...one),
        again: (...one) => door.again(...one),
        maySign: (what) => {
          steps.push('count');
          return door.maySign(what);
        },
      },
      now,
      wait: async () => faults.wait?.(),
      fetch: async (url, init) => {
        steps.push('provider');
        requests.push({ url, init });
        bodies.push(init.body);
        const said = await provider.submit(url.split('/submit/')[1]!, init.headers['X-Stamp-WebAuthn']!, init.body);
        return new Response(JSON.stringify(said.body), { status: said.status });
      },
    });
    const { next, waits, became } = client;
    if (!next || !waits || !became) throw new Error('It has somebody to ask.');
    return {
      ...client,
      next,
      waits,
      became,
      walletOf,
      send: (over: Partial<WalletTransaction> = {}) => client.sendTransaction(wallet.providerWalletId, wants(over)),
    };
  };
  const wants = (over: Partial<WalletTransaction> = {}): WalletTransaction => ({
    chainId: CHAIN,
    to: TO,
    data: '0xa9059cbb0001',
    value: '0x7',
    nonce: chain.at.latest,
    ...over,
  });
  /** Goes on until nothing that is in a block can be replaced any more. */
  const settle = () => [1, 2, 3, 4].forEach(() => chain.mine());
  return {
    passkey,
    provider,
    key,
    wallet,
    chain,
    faults,
    steps,
    clock,
    counted,
    handed,
    notes,
    rows,
    arrives,
    service,
    door,
    bodies,
    requests,
    page,
    wants,
    settle,
  };
}
const MINUTE = 60_000;
/** The number that the next one takes, whether anything can go in beside that one, and whether anything can beside an order that is only signed. */
const leavesAs = async (page: {
  next(chainId: number): Promise<number | null>;
  waits(chainId: number, taking: number | null): Promise<boolean | null>;
}) => {
  const next = await page.next(CHAIN);
  return [next, await page.waits(CHAIN, next), await page.waits(CHAIN, null)];
};
const LOST = { ok: false, failure: 'down' };
/** It was sent, so nobody says that nothing was, and it is over. */
const NEVER_COMES = { ok: false, failure: 'replaced', neverComes: true };

describe('the wallet that opens with a passkey sends exactly what was confirmed, once', () => {
  it('asks the passkey for the whole transaction, counts one signature and hands in what came back', async () => {
    const p = person();
    const sent = await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants());
    expect(sent).toEqual({ ok: true, data: { hash: viem.keccak256(p.handed[0] as Raw) } });
    expect([p.passkey.asked(), p.provider.signatures(), p.handed.length, p.counted.length]).toEqual([1, 1, 1, 1]);
    const went = viem.parseTransaction(p.handed[0] as Raw);
    expect(went).toMatchObject({
      type: 'eip1559',
      chainId: CHAIN,
      to: TO,
      value: 7n,
      data: '0xa9059cbb0001',
      gas: 75_000n,
      maxFeePerGas: 2n * 10n ** 9n,
      maxPriorityFeePerGas: 10n ** 8n,
    });
    expect(await viem.recoverTransactionAddress({ serializedTransaction: p.handed[0] as Raw })).toBe(p.wallet.address);
    const request = JSON.parse(p.bodies[0]!);
    expect(request).toMatchObject({
      type: 'ACTIVITY_TYPE_SIGN_TRANSACTION_V2',
      organizationId: p.wallet.providerWalletId.split('/')[0],
      parameters: { signWith: p.wallet.address, type: 'TRANSACTION_TYPE_ETHEREUM' },
    });
    // Our service counts the very thing that the provider signs, and reads in it what it does.
    expect(p.counted).toEqual([{ what: 'transaction', chainId: CHAIN, unsigned: `0x${request.parameters.unsignedTransaction}` }]);
  });

  it('sends nothing when what comes back differs in any field, or somebody else signed it', async () => {
    const other = accounts.privateKeyToAccount(accounts.generatePrivateKey());
    const changed: Array<[string, Record<string, unknown>]> = [
      ['network', { chainId: 84532 }],
      ['receiver', { to: '0x4444444444444444444444444444444444444444' }],
      ['value', { value: 8n }],
      ['data', { data: '0xa9059cbb0002' }],
      ['number', { nonce: 1 }],
      ['gas', { gas: 75_001n }],
      ['fee cap', { maxFeePerGas: 2n * 10n ** 9n + 1n }],
      ['tip', { maxPriorityFeePerGas: 10n ** 8n + 1n }],
      ['access list', { accessList: [{ address: TO, storageKeys: [] }] }],
      ['kind', { type: 'legacy', gasPrice: 1n, maxFeePerGas: undefined, maxPriorityFeePerGas: undefined }],
      ['signer', {}],
    ];
    for (const [what, over] of changed) {
      const p = person();
      p.provider.faults.spoil = async (activity, who) => {
        const asked = viem.parseTransaction(`0x${JSON.parse(p.bodies[0]!).parameters.unsignedTransaction}` as Raw);
        const by = what === 'signer' ? other : who.account;
        const signedTransaction = (await by.signTransaction({ ...asked, ...over } as never)).slice(2);
        return { ...activity, result: { signTransactionResult: { signedTransaction } } };
      };
      expect(await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants()), what).toEqual({
        ok: false,
        failure: 'not_as_shown',
        nothingSent: true,
      });
      expect(p.handed, what).toEqual([]);
    }
    for (const answer of [undefined, '', '0x02', 'zz', '02c0', { r: '1' }]) {
      const p = person();
      p.provider.faults.spoil = (activity) => ({ ...activity, result: { signTransactionResult: { signedTransaction: answer } } });
      expect(await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants()), String(answer)).toEqual({
        ok: false,
        failure: 'not_as_shown',
        nothingSent: true,
      });
      expect(p.handed, String(answer)).toEqual([]);
    }
  });

  // Catches: somebody who can neither pay nor order for half an hour, because the network lost two of theirs and nobody hands them in again.
  it('what the network lost goes in again by itself, the very same and each once, and then the next one goes', async () => {
    for (const asks of ['became', 'waits', 'send'] as const) {
      const p = person();
      const first = await p.page();
      const both = [{ nonce: 0 }, { nonce: 1, value: '0x8' }];
      for (const one of both) expect((await first.send(one)).ok).toBe(true);
      const hashes = p.handed.map((raw) => viem.keccak256(raw as Raw));
      p.chain.forget();
      // Loaded anew, so nothing is known here.
      const page = await p.page();
      if (asks === 'became') expect(await page.became(p.wants(both[1]))).toMatchObject(LOST);
      else if (asks === 'waits') expect(await page.waits(CHAIN, null)).toBe(true);
      else expect(await page.send({ nonce: 0, value: '0x9' })).toMatchObject({ failure: 'in_doubt', nothingSent: true });
      await vi.waitFor(() => expect([...p.chain.waiting.keys()], asks).toEqual(hashes));
      p.settle();
      for (const [n, one] of both.entries()) expect(await page.became(p.wants(one))).toEqual({ ok: true, data: { hash: hashes[n] } });
      expect(await leavesAs(page)).toEqual([2, false, false]);
      expect((await page.send({ nonce: 2, value: '0x9' })).ok).toBe(true);
      expect(p.provider.signatures()).toBe(3);
    }
  });
  it('asks for that now and then, not with every look, and never for somebody who left', async () => {
    const p = person();
    await (await p.page()).send();
    p.chain.forget();
    const again = vi.spyOn(p.door, 'again');
    const page = await p.page();
    page.walletOf('person');
    const looks = [page.waits(CHAIN, null), page.became(p.wants())];
    page.walletOf(null);
    await Promise.all(looks);
    expect(again).not.toHaveBeenCalled();
    page.walletOf('person');
    for (let n = 0; n < 3; n += 1) await page.waits(CHAIN, null);
    expect(again).toHaveBeenCalledTimes(1);
  });

  it('refuses every real network before anything is read, counted or asked', async () => {
    for (const chainId of [1, 10, 56, 137, 8453, 42161, 999, 0, -1, 1.5, Number.NaN]) {
      const p = person();
      expect(await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants({ chainId })), String(chainId)).toEqual({
        ok: false,
        failure: 'real_network',
        nothingSent: true,
      });
      expect([p.chain.asked, p.counted, p.passkey.asked(), p.bodies, p.handed], String(chainId)).toEqual([[], [], 0, [], []]);
    }
  });

  it('hands in the very same bytes while nobody answers, with one passkey and one signature', async () => {
    const p = person();
    p.service.does = 'dies before';
    const client = await p.page();
    const first = await client.sendTransaction(p.wallet.providerWalletId, p.wants());
    expect(first).toEqual({ ok: false, failure: 'down' });
    expect(new Set(p.handed).size).toBe(1);
    p.service.does = 'takes';
    const again = await client.sendTransaction(p.wallet.providerWalletId, p.wants());
    expect(again).toEqual({ ok: true, data: { hash: viem.keccak256(p.handed[0] as Raw) } });
    expect(new Set(p.handed).size).toBe(1);
    expect([p.passkey.asked(), p.provider.signatures(), p.counted.length, p.chain.waiting.size]).toEqual([1, 1, 1, 1]);
  });

  it('when it went in and only the answer was lost, looks and says that it is sent, and sends no second one', async () => {
    const p = person();
    p.service.does = 'dies after';
    const hash = () => viem.keccak256(p.handed[0] as Raw);
    expect(await (await p.page()).send()).toEqual({ ok: true, data: { hash: hash() } });
    // A new page, the same press: it waits there under that number.
    expect(await (await p.page()).send()).toEqual({ ok: true, data: { hash: hash() } });
    p.chain.mine();
    // Whoever kept the number asks with it again, and hears of the one that stands.
    expect(await (await p.page()).send({ nonce: 0 })).toEqual({ ok: true, data: { hash: hash() } });
    expect([p.passkey.asked(), p.provider.signatures(), p.chain.mined.size, new Set(p.handed).size]).toEqual([1, 1, 1, 1]);
    // Each of the later ones got its answer and is over, so it keeps nothing of that number from going in again.
    expect(p.rows().map(({ is }) => is)).toEqual(['handed in', 'closed', 'closed']);
  });

  describe('while nobody can say what became of the last one', () => {
    /** Our service got it and noted it, and the network forgot it. */
    const doubt = async () => {
      const p = person();
      p.chain.at.dead = false;
      const page = await p.page();
      p.service.does = 'is late';
      expect(await page.send()).toEqual(LOST);
      p.arrives();
      p.chain.forget();
      p.service.does = 'takes';
      return { p, page };
    };
    const waits = (p: ReturnType<typeof person>, more: object = {}) => ({
      ok: false,
      failure: 'in_doubt',
      nothingSent: true,
      waits: { to: TO, since: p.clock.now, until: p.clock.now + 5 * MINUTE, ...more },
    });

    // Catches: something else under the number of a lost one, which pushes it out without a word.
    it('nothing else is begun, on this page, on a new one or on another device, and the person hears which one is waited for and until when', async () => {
      const { p, page } = await doubt();
      for (const at of [page, await p.page()])
        for (const over of [{ value: '0x8' }, { to: `0x${'44'.repeat(20)}` }, { data: '0x' }]) {
          const said = await at.send(over);
          expect(said).toEqual(waits(p));
          if (!said.ok)
            expect(waitsWords(said.waits, p.clock.now)).toMatch(
              /^Your transaction to 0x3333…3333 from \d\d:\d5 isn’t through yet\. Nothing more is sent until it is, or until \d\d:\d0\.$/,
            );
          expect(await at.send({ ...over, nonce: 1 }), 'nor under the next number').toMatchObject({
            failure: expect.stringMatching(/in_doubt|chain/),
          });
        }
      // The lost one is there again, and nothing else.
      expect([p.passkey.asked(), [...p.chain.waiting.keys()]]).toEqual([1, [p.notes()[0]!.hash]]);
    });

    // Catches: a wallet that never sends again, because a transaction that never comes is waited for without an end.
    it('after five minutes something else may take its number, never the next, and that is said first', async () => {
      const { p } = await doubt();
      const page = await p.page();
      const since = p.clock.now;
      p.clock.now += 5 * MINUTE;
      const other = { value: '0x8' };
      const first = await page.send(other);
      expect(first).toEqual({
        ok: false,
        failure: 'in_doubt',
        nothingSent: true,
        waits: { to: TO, since, until: p.clock.now, instead: true },
      });
      if (!first.ok)
        expect(waitsWords(first.waits)).toContain('Press again to send this one instead of it: only one of the two can go in.');
      expect(await page.send(other)).toMatchObject({ ok: true });
      const [old, instead] = [p.handed[0], p.handed.at(-1)].map((raw) => viem.parseTransaction(raw as Raw));
      expect(instead!.nonce).toBe(old!.nonce);
      // Catches: a price that goes up with each one that the network has long forgotten, until nobody can pay it.
      expect(instead!.maxFeePerGas).toBe(old!.maxFeePerGas);
      // Both are remembered, and only one of them can be in a block.
      expect(p.notes()).toHaveLength(2);
      p.settle();
      expect(p.chain.take(p.handed[0]!)).toBe('nonce too low');
      expect(p.chain.mined.size).toBe(1);
      expect(await page.send({ nonce: 0 }), 'whoever still asks for the first one').toEqual(NEVER_COMES);
    });

    it('one that the network has but no block takes gives its number back too', async () => {
      const p = person();
      const first = await p.page();
      expect(await first.send()).toMatchObject({ ok: true });
      p.chain.at.price = 9n * 10n ** 9n;
      p.chain.mine();
      const pending = (page: typeof first) => page.read('eth_getTransactionCount', [p.wallet.address, 'pending'], CHAIN);
      expect(await leavesAs(first)).toEqual([1, true, true]);
      p.clock.now += 5 * MINUTE - 1;
      // Catches: the number of one that this page called sent a moment ago, given to the next one, which would push it out.
      expect(await leavesAs(first), 'what comes next stands behind it').toEqual([1, true, true]);
      const page = await p.page();
      expect(await leavesAs(page), 'nobody gets its number while it is waited for').toEqual([1, true, true]);
      p.clock.now += 1;
      expect(await leavesAs(page), 'the next one takes its number, and one that is only signed doesn’t').toEqual([0, false, true]);
      // Catches: "nothing waits" read out of a number that was given back.
      expect([await pending(first), await pending(page)], 'and whoever only looks reads what the network says').toEqual(['0x1', '0x1']);
      expect(await page.became(p.wants({ nonce: 0 })), 'it is still on its way').toMatchObject({
        ok: true,
      });
      expect(await page.send({ value: '0x8' })).toMatchObject({ failure: 'in_doubt', waits: { instead: true } });
      expect(await page.send({ value: '0x8' })).toMatchObject({ ok: true });
      p.chain.mine();
      expect([...p.chain.mined.values()].map((raw) => viem.parseTransaction(raw).value)).toEqual([8n]);
    });

    // Catches: a press for the first one that pushes out the second, which the person was told is sent.
    it('whoever presses for the first one again, when another has its number, hears that it would go out instead of that one', async () => {
      const { p, page } = await doubt();
      p.clock.now += 5 * MINUTE;
      const other = { value: '0x8', to: `0x${'44'.repeat(20)}` };
      await page.send(other);
      expect(await page.send(other)).toMatchObject({ ok: true });
      const since = p.clock.now;
      const waits = { to: other.to, since, until: since + 5 * MINUTE };
      expect(await page.send(), 'it may still arrive').toEqual({ ...LOST, waits });
      // Catches: a press that is over and stays open, so that for minutes the one that has the number can't go in again when the network loses it.
      expect(p.rows().filter(({ is }) => is === 'open')).toEqual([]);
      p.clock.now += 5 * MINUTE;
      const went = [p.passkey.asked(), p.handed.length, [...p.chain.waiting.keys()]];
      const said = await page.send();
      expect(said).toEqual({ ...LOST, waits: { to: other.to, since, until: p.clock.now, instead: true } });
      if (!said.ok) expect(waitsWords(said.waits)).toContain('Press again to send this one instead of it');
      expect([p.passkey.asked(), p.handed.length, [...p.chain.waiting.keys()]], 'nothing is touched by that press').toEqual(went);
      expect(await page.send()).toMatchObject({ ok: true });
      p.settle();
      expect([...p.chain.mined.values()].map((raw) => viem.parseTransaction(raw).value)).toEqual([7n]);
    });

    // Catches: a second signature paid for, for one that already offers more than the one it goes out instead of.
    it.each(['dies before', 'is late'] as const)(
      'one that went after another one goes in again as it is (our service %s)',
      async (does) => {
        const { p } = await doubt();
        const page = await p.page();
        p.clock.now += 5 * MINUTE;
        const other = { value: '0x8' };
        expect(await page.send(other)).toMatchObject({ waits: { instead: true } });
        p.service.does = does;
        expect(await page.send(other)).toEqual(LOST);
        p.arrives();
        p.chain.forget();
        p.service.does = 'takes';
        expect(await page.send(other)).toMatchObject({ waits: { instead: true } });
        expect(await page.send(other)).toMatchObject({ ok: true });
        expect([p.passkey.asked(), new Set(p.handed).size]).toEqual([2, 2]);
      },
    );

    // Catches: "it is sent" because something waits under its number, which is somebody else's.
    it('"sent" is said only of what the network knows by its hash', async () => {
      const { p, page } = await doubt();
      const theirs = accounts.privateKeyToAccount(p.key).signTransaction({
        type: 'eip1559',
        chainId: CHAIN,
        to: TO,
        value: 1n,
        nonce: 0,
        gas: 21_000n,
        maxFeePerGas: 10n ** 11n,
        maxPriorityFeePerGas: 10n ** 10n,
      });
      expect(p.chain.take(await theirs)).toBeNull();
      expect(await page.send()).toEqual(LOST);
      // Nobody can show that one, and a node that is behind would look just the same. So there is only where to look, however long ago it was.
      for (const blocks of [4, 200]) {
        for (let n = 0; n < blocks; n += 1) p.chain.mine();
        expect(await page.send({ nonce: 0 })).toEqual({ ...LOST, look: p.wallet.address });
      }
    });

    // Catches: "nothing waits" about one that the network doesn't show, but that our service handed in.
    it('what our service handed in still waits, also when the network has forgotten it', async () => {
      const { p, page } = await doubt();
      expect(await leavesAs(page), 'whoever takes its number is asked once more when they send').toEqual([0, false, true]);
      p.clock.now += 5 * MINUTE;
      expect(await leavesAs(page), 'the next one takes its number, and one that is only signed doesn’t').toEqual([0, false, true]);
    });

    // Catches: the same signature handed in for ever, and another one paid for that offers no more than the one that got nowhere.
    it('one that no node takes is signed once more, for a higher fee', async () => {
      const p = person();
      p.chain.at.odd = 'for good';
      const page = await p.page();
      expect(await page.send()).toEqual(LOST);
      p.chain.at.odd = null;
      expect(await page.send(), 'the very same one gets nowhere either').toEqual(LOST);
      expect(p.passkey.asked()).toBe(1);
      p.chain.at.price = (p.chain.at.price * 99n) / 100n;
      expect(await page.send()).toMatchObject({ ok: true });
      const [old, fresh] = [p.handed[0], p.handed.at(-1)].map((raw) => viem.parseTransaction(raw as Raw));
      expect([p.passkey.asked(), fresh!.nonce, fresh!.maxFeePerGas! > old!.maxFeePerGas!]).toEqual([2, 0, true]);
    });

    // Catches: "another one took its number", read from the number alone, while no one of ours can be shown in a block.
    it('of two that went in, neither is over because somebody else’s has their number', async () => {
      const { p } = await doubt();
      p.clock.now += 5 * MINUTE;
      const page = await p.page();
      await page.send({ value: '0x8' });
      expect(await page.send({ value: '0x8' })).toMatchObject({ ok: true });
      p.chain.forget();
      const fees = { gas: 21_000n, maxFeePerGas: 10n ** 11n, maxPriorityFeePerGas: 10n ** 10n };
      const theirs = { type: 'eip1559', chainId: CHAIN, to: TO, value: 1n, nonce: 0, ...fees } as const;
      expect(p.chain.take(await accounts.privateKeyToAccount(p.key).signTransaction(theirs))).toBeNull();
      p.settle();
      for (const value of ['0x7', '0x8']) {
        expect(await page.send({ nonce: 0, value })).toEqual({ ...LOST, look: p.wallet.address });
        expect(await page.became(p.wants({ nonce: 0, value }))).toEqual({ ...LOST, look: p.wallet.address });
      }
    });

    // Catches: a tab that hands in the same stale one for ever.
    it('when the fee rose, that press is over, and the next one signs the same thing once more under the same number', async () => {
      const { p, page } = await doubt();
      p.chain.at.price = 5n * 10n ** 9n;
      expect(await page.send(), 'our service had it before, so nobody can say that it isn’t out').toEqual(LOST);
      expect(p.passkey.asked()).toBe(1);
      expect(await page.send()).toMatchObject({ ok: true });
      expect([p.passkey.asked(), new Set(p.handed).size, p.chain.waiting.size]).toEqual([2, 2, 1]);
      const [old, fresh] = [p.handed[0], p.handed.at(-1)].map((raw) => viem.parseTransaction(raw as Raw));
      expect([fresh!.nonce, fresh!.value, fresh!.maxFeePerGas]).toEqual([old!.nonce, old!.value, 10n ** 10n]);
    });

    it('an answer that is no answer is no word of it', async () => {
      for (const lie of [false, true, '0x0', {}, [], { hash: `0x${'ab'.repeat(32)}` }]) {
        const { p, page } = await doubt();
        p.chain.at.lies = lie;
        p.service.does = 'dies before';
        expect(await page.send(), JSON.stringify(lie)).toEqual(LOST);
      }
    });

    // Catches: "another one went in" by a block that is replaced a moment later.
    it('that another one took its number is said only once no block can change it', async () => {
      const { p, page } = await doubt();
      p.clock.now += 5 * MINUTE;
      const other = await p.page();
      await other.send({ value: '0x8' });
      await other.send({ value: '0x8' });
      p.chain.mine();
      expect(await page.send({ nonce: 0 })).toEqual({ ...LOST, look: p.wallet.address });
      p.settle();
      expect(await page.send({ nonce: 0 })).toEqual(NEVER_COMES);
    });
  });

  it('one that is sent doesn’t hold up the next one of the same page', async () => {
    const p = person();
    const page = await p.page();
    expect(await page.send()).toMatchObject({ ok: true });
    expect(await page.send({ nonce: 1, value: '0x8' })).toMatchObject({ ok: true });
    // The very same again a moment later is more likely a second click than a second wish, so it waits for the first to be in a block.
    expect(await page.send({ nonce: 2 })).toMatchObject({ failure: 'twice', nothingSent: true, waits: { to: TO } });
    p.chain.mine();
    expect(await page.send({ nonce: 2 })).toMatchObject({ ok: true });
    p.chain.mine();
    expect(p.chain.mined.size).toBe(3);
  });

  // Catches: one payment that goes in twice, because it waits under a later number that nobody looked at.
  describe('the same thing never goes out under a second number while the first can still go in', () => {
    /** Two in a row, and the network has forgotten both. */
    const forgotten = async () => {
      const p = person();
      const first = await p.page();
      expect(await first.send()).toMatchObject({ ok: true });
      expect(await first.send({ nonce: 1, value: '0x8' })).toMatchObject({ ok: true });
      const both = [...p.chain.waiting.values()];
      p.chain.forget();
      p.clock.now += 5 * MINUTE;
      return { p, first, both };
    };
    it.each(['in the same page', 'on another device'])('under a lower one, however often it is pressed: %s', async (where) => {
      const { p, first, both } = await forgotten();
      const page = where === 'in the same page' ? first : await p.page();
      expect(await page.next(CHAIN)).toBe(0);
      const asked = p.passkey.asked();
      for (const _ of [1, 2, 3])
        expect(await page.send({ value: '0x8' })).toMatchObject({ failure: 'twice', nothingSent: true, waits: { to: TO } });
      expect(p.passkey.asked(), 'and nobody signs for nothing').toBe(asked);
      // Something else fills the number before it, with a word first, and then the one that waited goes in by itself: once.
      expect(await page.send({ value: '0x9' })).toMatchObject({ failure: 'in_doubt', waits: { instead: true } });
      expect(await page.send({ value: '0x9' })).toMatchObject({ ok: true });
      p.chain.take(both[1]!);
      p.chain.mine();
      expect([...p.chain.mined.values()].map((raw) => viem.parseTransaction(raw).value)).toEqual([9n, 8n]);
    });
    it('under a higher one, also when its answer got lost', async () => {
      const p = person();
      const page = await p.page();
      p.service.does = 'is late';
      expect(await page.send()).toEqual(LOST);
      p.service.does = 'takes';
      p.arrives();
      expect(await (await p.page()).send({ nonce: 1 })).toMatchObject({ failure: 'twice', nothingSent: true });
      p.chain.mine();
      expect(await (await p.page()).send({ nonce: 1 }), 'and once more when somebody wants that after it went in').toMatchObject({
        ok: true,
      });
    });
    it('also when the page never heard of the first: our service doesn’t take it', async () => {
      const { p, first, both } = await forgotten();
      const { open } = p.door;
      p.door.open = async (...one) => (await open(...one))?.filter(({ nonce }) => nonce === 0) ?? null;
      await first.send({ value: '0x8' });
      expect(await first.send({ value: '0x8' })).toMatchObject({ failure: 'twice', nothingSent: true });
      // The two that the network had lost are there again. This one never got there.
      await vi.waitFor(() => expect([...p.chain.waiting.values()]).toEqual(both));
    });
  });

  // Catches: money that somebody takes out while its owner waits for a payment that hangs.
  describe('a stop for protected money', () => {
    const stop = { data: STOP, value: '0x0', urgent: true } as const;
    const isIn = (p: ReturnType<typeof person>) => {
      p.chain.mine();
      return [...p.chain.mined.values()].map((raw) => viem.parseTransaction(raw).data);
    };
    it('takes the place of what hangs, in any page, without a word before', async () => {
      const p = person();
      const page = await p.page();
      expect(await page.send()).toMatchObject({ ok: true });
      expect(await page.next(CHAIN, true)).toBe(0);
      expect(await page.send(stop)).toMatchObject({ ok: true });
      expect(isIn(p)).toEqual([STOP]);
    });
    it('goes out beside a press that waits for its passkey, and that one doesn’t go in after it', async () => {
      const p = person();
      const [page, other] = [await p.page(), await p.page()];
      let go: (answer: undefined) => void = () => {};
      p.faults.passkey = () => new Promise((resolve) => (go = resolve));
      const waits = other.send();
      await vi.waitFor(() => expect(p.passkey.asked() + p.steps.length).toBeGreaterThan(0));
      p.faults.passkey = undefined as never;
      expect(await page.send(stop)).toMatchObject({ ok: true });
      go(undefined);
      expect(await waits).toMatchObject({ ok: false });
      expect(isIn(p)).toEqual([STOP]);
    });
    it('waits for nobody’s list, and offers more each time that it offered too little', async () => {
      const p = person();
      const page = await p.page();
      p.chain.at.price *= 3n;
      expect(await page.send()).toMatchObject({ ok: true });
      p.chain.at.price /= 3n;
      const { handedIn } = p.door;
      p.door.handedIn = () => new Promise(() => {});
      const fresh = await p.page();
      const said: unknown[] = [];
      for (let n = 0; n < 4 && !said.includes(true); n += 1) {
        const one = await fresh.send(stop);
        said.push(one.ok || one.failure);
      }
      expect(said.at(-1)).toBe(true);
      expect(new Set(said.slice(0, -1))).toEqual(new Set(said.length > 1 ? ['fee_rose'] : []));
      p.door.handedIn = handedIn;
      expect(isIn(p)).toEqual([STOP]);
    });
    it('pressed again a moment later is the same one, and after a while a dearer one', async () => {
      const p = person();
      const page = await p.page();
      expect(await page.send(stop)).toMatchObject({ ok: true });
      expect(await page.send(stop)).toMatchObject({ ok: true });
      expect(p.passkey.asked()).toBe(1);
      p.clock.now += 31_000;
      expect(await page.send(stop)).toMatchObject({ ok: true });
      expect([p.passkey.asked(), p.chain.waiting.size]).toEqual([2, 1]);
      expect(isIn(p)).toEqual([STOP]);
    });
  });

  describe('signing out', () => {
    // Catches: what one person signed, or where it went, in the hands of the next one at this browser.
    it('leaves nothing of the wallet in the page, and whoever comes back finds the one without an answer', async () => {
      const p = person();
      const page = await p.page();
      page.walletOf('alice');
      p.service.does = 'is late';
      expect(await page.send()).toEqual(LOST);
      page.walletOf('alice');
      expect(await page.send()).toEqual(LOST);
      expect(p.passkey.asked(), 'the same person still has it').toBe(1);
      // Each press closed the one before it, so of the two only the last one goes in.
      p.arrives();
      expect(p.notes()).toHaveLength(1);
      p.chain.forget();
      page.walletOf(null);
      page.walletOf('alice');
      p.service.does = 'takes';
      p.door.again = async () => {};
      expect(await page.send({ value: '0x8' })).toMatchObject({ failure: 'in_doubt', waits: { to: TO } });
      expect(await page.send()).toMatchObject({ ok: true });
      expect(p.passkey.asked(), 'nothing signed was left').toBe(2);
      p.chain.mine();
      expect(p.chain.mined.size).toBe(1);
    });

    // Catches: a step of somebody who left, however quickly the same person is back.
    describe('ends what is under way, wherever that is, also when the same person signs in again', () => {
      type P = ReturnType<typeof person>;
      type Leave = () => void;
      const before: Record<string, (p: P, leave: Leave) => void> = {
        'while the network is read': (p, leave) => {
          const { read } = p.chain;
          p.chain.read = (method, ...more) => (method === 'eth_estimateGas' && leave(), read(method, ...more));
        },
        'while our service is asked what is out': (p, leave) => {
          const { open } = p.door;
          p.door.open = (...one) => (leave(), open(...one));
        },
        'while the passkey is up': (p, leave) => (p.faults.passkey = () => (leave(), undefined)),
        'while it is counted': (p, leave) => {
          const { maySign } = p.door;
          p.door.maySign = (what) => (leave(), maySign(what));
        },
        'while the provider signs': (p, leave) => (p.provider.faults.spoil = (activity: object) => (leave(), activity)),
        'while the provider is asked again': (p, leave) => {
          p.provider.faults.before = () => ({ status: 502, body: {} });
          p.faults.wait = leave;
        },
      };
      for (const [when, set] of Object.entries(before))
        it(when, async () => {
          for (const isBack of [false, true]) {
            const p = person();
            let at = -1;
            let page!: Awaited<ReturnType<P['page']>>;
            set(p, () => {
              if (at >= 0) return;
              at = p.steps.length;
              page.walletOf(null);
              if (isBack) page.walletOf('alice');
            });
            page = await p.page();
            page.walletOf('alice');
            // Nothing is closed for somebody who left, so one from another tab or device may still go in.
            expect(await page.send()).toEqual(LOST);
            expect([p.handed, p.chain.ever.size]).toEqual([[], 0]);
            expect(p.steps.slice(at), 'no step comes after it').toEqual([]);
            // Catches: what our service said to whoever left, taken for an answer to whoever is here now.
            p.service.away = true;
            expect(await page.send(), 'nobody said yet what is out').toEqual(LOST);
          }
        });

      const after: Record<string, (p: P, leave: Leave) => void> = {
        'while it is handed in': (p, leave) => {
          const { handIn } = p.door;
          p.door.handIn = (...one) => (leave(), handIn(...one));
        },
        'while the network is asked for it': (p, leave) => {
          const { read } = p.chain;
          p.chain.read = (method, ...more) => (method === 'eth_getTransactionReceipt' && leave(), read(method, ...more));
        },
        'between two tries': (p, leave) => (p.faults.wait = leave),
      };
      for (const [when, set] of Object.entries(after))
        it(`${when}: it isn’t handed in again, and nobody says that nothing was sent`, async () => {
          const p = person();
          p.service.does = 'dies before';
          let page!: Awaited<ReturnType<P['page']>>;
          let asked = -1;
          set(p, () => {
            if (asked < 0) asked = p.chain.asked.length;
            page.walletOf(null);
            page.walletOf('alice');
          });
          page = await p.page();
          page.walletOf('alice');
          expect(await page.send()).toEqual(LOST);
          expect(p.handed).toHaveLength(1);
          // The one that was just being asked still gets there.
          expect(p.chain.asked.length, 'nor is the network asked for them').toBeLessThanOrEqual(asked + 1);
        });

      // Catches: whose visit it is, looked up only once the part that signs has been loaded, when somebody else may already sit here.
      it('while the part that signs is still loading', async () => {
        for (const isBack of [false, true]) {
          const p = person();
          const page = await p.page();
          page.walletOf('alice');
          const asked = [page.send(), page.signMessage(p.wallet.providerWalletId, 'x')];
          page.walletOf(null);
          if (isBack) page.walletOf('alice');
          expect(await Promise.all(asked)).toEqual([LOST, { ok: false, failure: 'refused', nothingSent: true }]);
          expect([p.steps, p.handed]).toEqual([[], []]);
        }
      });

      // Catches: "nothing left your wallet" about one that is out from before.
      it('before our service answers: nobody says that nothing was sent, whatever this page heard until then', async () => {
        const p = person();
        const page = await p.page();
        page.walletOf('alice');
        p.service.does = 'is late';
        expect(await page.send()).toEqual(LOST);
        p.arrives();
        p.service.does = 'takes';
        const { open } = p.door;
        for (const over of [{ value: '0x8' }, {}]) {
          p.door.open = open;
          expect(await page.send({ value: '0x9' })).toMatchObject({ failure: 'in_doubt' });
          p.door.open = (...one) => (page.walletOf(null), page.walletOf('alice'), open(...one));
          expect(await page.send(over)).toEqual(LOST);
        }
        expect(new Set(p.handed).size).toBe(1);
      });

      // Catches: our service asked with the sign-in of whoever came next, for the wallet of whoever left.
      it('while the wallet’s next number is read: nothing more is asked', async () => {
        for (const at of [1, 2, 3]) {
          const p = person();
          const page = await p.page();
          page.walletOf('alice');
          expect(await page.send()).toMatchObject({ ok: true });
          let asked = 0;
          const leaves = () => (asked += 1) === at && (page.walletOf(null), page.walletOf('alice'));
          const { read } = p.chain;
          const { handedIn } = p.door;
          p.chain.read = (...one) => (leaves(), read(...one));
          p.door.handedIn = (...one) => (leaves(), handedIn(...one));
          expect(await page.next(CHAIN)).toBeNull();
          expect(asked, `after the ${at}. question`).toBe(at);
        }
      });

      it('a signature that isn’t a transaction too', async () => {
        for (const where of ['passkey', 'count', 'provider'] as const) {
          const p = person();
          let page!: Awaited<ReturnType<P['page']>>;
          const leave = () => (page.walletOf(null), page.walletOf('alice'));
          before[{ passkey: 'while the passkey is up', count: 'while it is counted', provider: 'while the provider signs' }[where]]!(
            p,
            leave,
          );
          page = await p.page();
          page.walletOf('alice');
          expect(await page.signMessage(p.wallet.providerWalletId, 'x'), where).toEqual({
            ok: false,
            failure: 'refused',
            nothingSent: true,
          });
          expect(p.steps.at(-1), where).toBe(where);
        }
      });
    });
  });

  // Catches: signatures that are used up by a passkey that was turned away, and ones that the provider made and nobody counted.
  it('counts after the passkey and before the provider, which gets nothing that isn’t counted', async () => {
    const all = async (p: ReturnType<typeof person>) => {
      const page = await p.page();
      return [await page.send(), await page.signMessage(p.wallet.providerWalletId, 'x')];
    };
    const goes = person();
    for (const said of await all(goes)) expect(said).toMatchObject({ ok: true });
    expect(goes.steps).toEqual(['passkey', 'count', 'provider', 'passkey', 'count', 'provider']);

    const turnedAway = person();
    turnedAway.faults.passkey = async () => ({ ok: false, failure: 'passkey', nothingSent: true });
    for (const said of await all(turnedAway)) expect(said).toMatchObject({ ok: false, failure: 'passkey' });
    expect(turnedAway.steps).toEqual(['passkey', 'passkey']);

    for (const [set, failure] of [
      [(p) => (p.service.may = 'share_used'), 'share_used'],
      [(p) => (p.door.maySign = async () => Promise.reject(new Error('no'))), 'down'],
    ] as Array<[(p: ReturnType<typeof person>) => void, string]>) {
      const uncounted = person();
      set(uncounted);
      for (const said of await all(uncounted)) expect(said).toEqual({ ok: false, failure, nothingSent: true });
      expect(uncounted.steps).toEqual(['passkey', 'count', 'passkey', 'count']);
    }
  });

  it('two presses at once are one', async () => {
    const p = person();
    const client = await p.page();
    const both = await Promise.all([1, 2].map(() => client.sendTransaction(p.wallet.providerWalletId, p.wants())));
    expect(both.filter((one) => one.ok)).toHaveLength(1);
    // Catches: "nothing was sent" about the very one that goes out in this moment.
    expect(both.find((one) => !one.ok)).toEqual(LOST);
    expect([p.passkey.asked(), p.chain.waiting.size]).toEqual([1, 1]);
  });

  // Catches: "nothing left your wallet" about a lost one that is pressed again while something else goes out.
  it('a press beside another one says that nothing was sent only when our service knows nothing of it', async () => {
    const p = person();
    const page = await p.page();
    p.service.does = 'is late';
    expect(await page.send()).toEqual(LOST);
    p.arrives();
    p.service.does = 'takes';
    const beside = async (over: Partial<WalletTransaction>) => (await Promise.all([page.send({ value: '0x8' }), page.send(over)]))[1];
    expect(await beside({})).toEqual(LOST);
    expect(await beside({ value: '0x9' })).toEqual({ ok: false, failure: 'in_doubt', nothingSent: true });
    p.service.away = true;
    expect(await beside({ value: '0x9' })).toEqual(LOST);
    expect([p.passkey.asked(), new Set(p.handed).size]).toEqual([1, 1]);
  });

  // Catches: two at once in a browser that keeps no lock for all its tabs.
  it('one page sends one at a time, also where the browser has no locks', async () => {
    vi.stubGlobal('navigator', {});
    try {
      const p = person();
      const page = await p.page();
      const both = await Promise.all([page.send({ value: '0x8' }), page.send({ value: '0x9' })]);
      expect(both).toEqual([expect.objectContaining({ ok: true }), { ok: false, failure: 'in_doubt', nothingSent: true }]);
      expect([p.passkey.asked(), p.handed.length]).toEqual([1, 1]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  // Catches: a wallet that never sends again, because the number before the one that waits is free and nothing may take it.
  it('a free number in front of the one that waits is filled after five minutes, and nobody else’s is pushed out for it', async () => {
    const p = person();
    const page = await p.page();
    const elsewhere = await accounts.privateKeyToAccount(p.key).signTransaction({
      type: 'eip1559',
      chainId: CHAIN,
      to: TO,
      value: 5n,
      nonce: 0,
      gas: 75_000n,
      maxFeePerGas: 2n * 10n ** 9n,
      maxPriorityFeePerGas: 10n ** 8n,
    });
    expect(p.chain.take(elsewhere)).toBeNull();
    expect(await page.send({ nonce: 1 })).toMatchObject({ ok: true });
    const first = { nonce: 0, value: '0x8' };
    p.clock.now += 5 * MINUTE - 1;
    p.chain.forget();
    expect(await page.send(first), 'it may still arrive').toMatchObject({ failure: 'in_doubt', waits: { to: TO } });
    p.clock.now += 1;
    p.chain.take(elsewhere);
    expect(await page.send(first), 'something of theirs has it').toMatchObject({ failure: 'in_doubt' });
    expect(p.passkey.asked()).toBe(1);
    p.chain.forget();
    expect(await page.send(first)).toMatchObject({ ok: true });
    p.chain.mine();
    expect([...p.chain.mined.values()].map((raw) => viem.parseTransaction(raw).value)).toEqual([8n]);
  });

  // Catches: somebody who can't order or move protected money any more, because payments that the network forgot count as out for good.
  it.each(['on the same page', 'on a page that was loaded anew'])(
    'whoever has some that the network forgot gets free by sending something else, %s',
    async (where) => {
      const p = person();
      const first = await p.page();
      for (const nonce of [0, 1]) expect(await first.send({ nonce, value: `0x${nonce + 1}` })).toMatchObject({ ok: true });
      p.chain.forget();
      // So late our service doesn’t hand them in again.
      p.clock.now += 24 * 60 * MINUTE;
      p.door.again = async () => {};
      const page = where === 'on the same page' ? first : await p.page();
      const pays = async (nonce: number, value: string) => {
        expect(await page.send({ nonce, value })).toMatchObject({ failure: 'in_doubt', waits: { instead: true } });
        expect(await page.send({ nonce, value })).toMatchObject({ ok: true });
        p.settle();
      };
      expect(await leavesAs(page), 'the second one could still go in beside it').toEqual([0, true, true]);
      await pays(0, '0x8');
      expect(await leavesAs(page), 'whatever takes the place of the second one goes').toEqual([1, false, true]);
      await pays(1, '0x9');
      expect(await leavesAs(page), 'and so does an order that is only signed').toEqual([2, false, false]);
      expect([...p.chain.mined.values()].map((raw) => viem.parseTransaction(raw).value)).toEqual([8n, 9n]);
    },
  );

  // Catches: one that offers too little, and everything behind it, stuck for as long as the page that called it sent is open.
  it('one that offers too little is freed by something else that is sent, in the page that sent it and in any other', async () => {
    const p = person();
    const first = await p.page();
    expect(await first.send()).toMatchObject({ ok: true });
    p.chain.at.price = 9n * 10n ** 9n;
    p.chain.mine();
    expect(await leavesAs(first), 'for a while it stays in front').toEqual([1, true, true]);
    p.clock.now += 5 * MINUTE;
    expect(await leavesAs(first)).toEqual([0, false, true]);
    const page = await p.page();
    expect(await leavesAs(page)).toEqual([0, false, true]);
    await page.send({ value: '0x8' });
    expect(await page.send({ value: '0x8' })).toMatchObject({ ok: true });
    p.settle();
    expect(await leavesAs(page)).toEqual([1, false, false]);
  });

  it('the same request again while the provider is silent is one signature; without any answer it may be signed, and still nothing went in', async () => {
    const p = person();
    let silent = 2;
    p.provider.faults.before = () => (silent-- > 0 ? { status: 502, body: {} } : null);
    expect(await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants())).toMatchObject({ ok: true });
    expect([new Set(p.bodies).size, p.bodies.length, p.passkey.asked(), p.provider.signatures()]).toEqual([1, 3, 1, 1]);

    const lost = person();
    // It signed, and each answer is lost on the way.
    lost.provider.faults.spoil = () => ({ status: 'ACTIVITY_STATUS_PENDING' });
    expect(await (await lost.page()).sendTransaction(lost.wallet.providerWalletId, lost.wants())).toEqual({ ...LOST, nothingSent: true });
    expect([lost.provider.signatures(), lost.handed.length, lost.rows().map(({ is }) => is)]).toEqual([1, 0, ['closed']]);
  });

  it('says plainly why it can’t send, and that nothing left', async () => {
    const why = async (set: (p: ReturnType<typeof person>) => void, over: Partial<WalletTransaction> = {}) => {
      const p = person();
      set(p);
      const said = await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants(over));
      expect(p.chain.waiting.size).toBe(0);
      expect(said).toMatchObject({ ok: false, nothingSent: true });
      return said.ok ? null : said.failure;
    };
    expect(await why((p) => (p.chain.at.has = 0n))).toBe('fee');
    expect(await why((p) => (p.chain.at.has = 1000n))).toBe('fee');
    expect(await why((p) => (p.chain.at.gas = null))).toBe('chain');
    expect(await why((p) => (p.chain.at.gas = 0n))).toBe('chain');
    expect(await why((p) => (p.service.may = 'share_used'))).toBe('share_used');
    expect(await why((p) => (p.chain.at.dead = true))).toBe('down');
    expect(await why((p) => (p.chain.at.price = 10n ** 14n))).toBe('fee');
    expect(await why((p) => ((p.chain.at.price = 10n ** 14n), (p.chain.at.has = 10n ** 21n)))).toBe('chain');
    expect(await why((p) => (p.service.may = 'spent'))).toBe('spent');
    expect(await why(() => {}, { nonce: 5 })).toBe('chain');
    expect(await why(() => {}, { to: '0x12' })).toBe('refused');
    expect(await why((p) => (p.provider.faults.before = () => ({ status: 429, body: { message: 'rate limited' } })))).toBe('busy');
    expect(
      await why(
        (p) => (p.provider.faults.before = () => ({ status: 429, body: { message: 'this organization is over its allotted quota' } })),
      ),
    ).toBe('spent');
    expect(await why((p) => (p.provider.faults.before = () => ({ status: 401, body: {} })))).toBe('other_passkey');
  });

  // Catches: "nothing was sent" after a new sign-in, about something that went out before it.
  it('says that nothing left only once our service closed it', async () => {
    const p = person();
    const page = await p.page();
    p.service.away = true;
    expect(await page.sendTransaction(p.wallet.providerWalletId, p.wants())).toEqual({ ok: false, failure: 'down' });
    p.service.away = false;
    p.service.may = 'share_used';
    expect(await page.sendTransaction(p.wallet.providerWalletId, p.wants())).toMatchObject({ failure: 'share_used', nothingSent: true });
    p.service.away = true;
    expect(await page.sendTransaction(p.wallet.providerWalletId, p.wants()), 'what it said to an earlier press').toEqual(LOST);
    expect(p.chain.ever.size).toBe(0);
  });

  describe('only our service’s answer proves that nothing went out', () => {
    /** The phone signs with the same wallet and hands it in, and this page hears nothing of it. */
    const phoneSends = async (p: ReturnType<typeof person>, { nonce, value }: { nonce: number; value: bigint }) => {
      const fees = { gas: 75_000n, maxFeePerGas: 2n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 8n };
      const tx = { type: 'eip1559', chainId: CHAIN, to: TO, data: '0xa9059cbb0001', nonce, value, ...fees } as const;
      const signed = await accounts.privateKeyToAccount(p.key).signTransaction(tx);
      const call = viem.keccak256(viem.stringToHex(callWords({ chainId: CHAIN, to: TO, value, data: tx.data })));
      const id = crypto.randomUUID();
      await p.door.open(CHAIN, { id, wallet: p.wallet.address, nonce, call }, 0);
      expect(await p.door.handIn(CHAIN, id, signed)).toEqual({ is: 'sent' });
    };
    /** This page knows the wallet well, and then the phone sends the second one. */
    const phoned = async () => {
      const p = person();
      const tab = await p.page();
      tab.walletOf('alice');
      expect(await tab.send()).toMatchObject({ ok: true });
      p.chain.mine();
      await phoneSends(p, { nonce: 1, value: 8n });
      return { p, tab, second: { nonce: 1, value: '0x8' } };
    };

    // Catches: "nothing was sent" about a payment of the phone, which is then paid a second time under the next number.
    it('what the phone sent is not called unsent here while our service, the network or both are silent', async () => {
      for (const isMined of [false, true])
        for (const [away, dead] of [
          [true, false],
          [true, true],
          [false, true],
        ] as const) {
          const { p, tab, second } = await phoned();
          if (isMined) p.chain.mine();
          p.service.away = away;
          p.chain.at.dead = dead;
          expect(await tab.send(second), JSON.stringify({ isMined, away, dead })).toEqual(LOST);
          expect(p.passkey.asked()).toBe(1);
        }
    });

    it('nor when a sign-out comes before our service answers, after this page had heard it once', async () => {
      const { p, tab, second } = await phoned();
      expect(await tab.send({ value: '0x9', nonce: 1 })).toMatchObject({ failure: 'in_doubt' });
      const { open } = p.door;
      p.door.open = (...one) => (tab.walletOf(null), open(...one));
      expect(await tab.send(second)).toEqual(LOST);
    });

    // Catches: an answer from the beginning of a press, held against what the phone did while the passkey was up.
    it('nor when the phone sent it while the passkey was asked here', async () => {
      const p = person();
      const tab = await p.page();
      p.faults.passkey = async () => {
        await phoneSends(p, { nonce: 0, value: 7n });
        return { ok: false, failure: 'passkey', nothingSent: true };
      };
      expect(await tab.send()).toEqual(LOST);
      expect(p.chain.waiting.size).toBe(1);
    });

    // Catches: "nothing was sent" from what our service said before the phone sent it, because it answers nothing now or somebody signed out.
    it('nor when it did so and our service is silent since, or this person signs out here', async () => {
      for (const then of ['silent', 'signed out'] as const) {
        const p = person();
        const tab = await p.page();
        tab.walletOf('alice');
        p.faults.passkey = async () => {
          await phoneSends(p, { nonce: 0, value: 7n });
          p.chain.mine();
          if (then === 'silent') p.service.away = true;
          else tab.walletOf(null);
          return { ok: false, failure: 'passkey', nothingSent: true };
        };
        expect(await tab.send(), then).toEqual(LOST);
        expect(p.chain.mined.size, then).toBe(1);
      }
    });

    // Catches: "nothing was sent" told to whoever signed in while our service was asked.
    it('nor when somebody signs out while it is closed', async () => {
      const p = person();
      const tab = await p.page();
      tab.walletOf('alice');
      p.chain.at.has = 0n;
      expect(await tab.send()).toMatchObject({ nothingSent: true });
      const { close } = p.door;
      p.door.close = async (...one) => {
        const said = await close(...one);
        tab.walletOf('bob');
        return said;
      };
      expect(await tab.send()).toEqual(LOST);
    });

    // Catches: a payment behind twenty newer ones, which a list that ends early doesn't show.
    it('nor when many others went out since, also when the first of them went out twice', async () => {
      const p = person();
      const page = await p.page();
      const sends = (nonce: number, value: bigint) => phoneSends(p, { nonce, value });
      for (let nonce = 0; nonce < 25; nonce += 1) await sends(nonce, BigInt(nonce + 1));
      p.settle();
      expect(await page.send({ nonce: 1, value: '0x2' })).toMatchObject({ ok: true });
      expect(await page.send({ nonce: 1, value: '0x63' })).toEqual({ ok: false, failure: 'replaced', nothingSent: true });
      expect(p.passkey.asked()).toBe(0);
    });

    // Another tab signed somebody else in, and this page doesn't know it yet: no passkey is asked for, and nothing is closed for that person.
    it('nor when somebody else is signed in by now', async () => {
      const p = person();
      const page = await p.page();
      const others = ourService(p.chain, TO, () => p.clock.now);
      const { open, close } = p.door;
      Object.assign(p.door, { open: others.door.open, close: others.door.close });
      expect(await Promise.all([page.send(), page.send({ value: '0x9' })])).toEqual([LOST, LOST]);
      expect([p.passkey.asked(), others.rows()]).toEqual([0, []]);
      Object.assign(p.door, { open, close });
      expect(await page.send()).toMatchObject({ ok: true });
    });

    // Catches: a network that isn't on the list asked for, or a "we don't know yet" about what can't be anywhere.
    it('where real money is nothing is ever handed in, so nobody has to be asked', async () => {
      const p = person();
      const page = await p.page();
      p.service.away = true;
      expect(await page.send({ chainId: 1 })).toEqual({ ok: false, failure: 'real_network', nothingSent: true });
      expect([p.chain.asked, p.steps]).toEqual([[], []]);
      // Also when whoever sends is asked itself.
      const { sendAsOwner } = await import('./owner-transaction');
      const never = () => Promise.reject(new Error('nobody is asked'));
      const door = { maySign: never, handedIn: never, open: never, close: never, handIn: never, again: never };
      expect(
        await sendAsOwner(
          { read: never, door, viem: never, sign: never },
          { address: p.wallet.address, walletId: 'w' },
          p.wants({ chainId: 1 }),
        ),
      ).toEqual({ ok: false, failure: 'real_network', nothingSent: true });
    });

    // Catches: the press after a warning that nobody got, which pushes the earlier one out.
    it('nothing takes the place of an earlier one before the person was told, also when our service goes silent in between', async () => {
      const p = person();
      p.service.does = 'is late';
      expect(await (await p.page()).send()).toEqual(LOST);
      p.arrives();
      p.chain.forget();
      p.service.does = 'takes';
      p.clock.now += 5 * MINUTE;
      const page = await p.page();
      const { close } = p.door;
      p.door.close = async () => null;
      expect(await page.send({ value: '0x8' })).toEqual(LOST);
      p.door.close = close;
      expect(await page.send({ value: '0x8' }), 'nobody was told yet').toMatchObject({ failure: 'in_doubt', waits: { instead: true } });
      expect(p.passkey.asked()).toBe(1);
      expect(await page.send({ value: '0x8' })).toMatchObject({ ok: true });
    });

    // Catches: a wallet that waits five minutes for something that our service turned away.
    it('what our service turns away is closed, and it holds up nothing else', async () => {
      const p = person();
      const page = await p.page();
      p.service.does = 'refuses';
      expect(await page.send()).toEqual({ ok: false, failure: 'chain', nothingSent: true });
      p.service.does = 'takes';
      expect(await page.send({ value: '0x8' })).toMatchObject({ ok: true });
    });

    // Catches: a sign-out that takes away what a press under way already knew to be out.
    it('nor when a sign-out ends a press for one whose answer was lost before our service got it', async () => {
      const p = person();
      const page = await p.page();
      page.walletOf('alice');
      p.service.does = 'is late';
      expect(await page.send()).toEqual(LOST);
      const { read } = p.chain;
      p.chain.read = (method, ...more) => (method === 'eth_getTransactionReceipt' && page.walletOf('bob'), read(method, ...more));
      expect(await page.send()).toEqual(LOST);
      p.arrives();
      expect(p.chain.waiting.size).toBe(1);
    });

    it('nor when it comes right after our service answered that it knows of nothing', async () => {
      const p = person();
      const page = await p.page();
      page.walletOf('alice');
      p.service.does = 'is late';
      expect(await page.send()).toEqual(LOST);
      const { read } = p.chain;
      p.chain.read = async (method, params, ...more) => {
        const said = await read(method, params, ...more);
        if (params[1] === 'pending') {
          for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
          page.walletOf('bob');
        }
        return said;
      };
      expect(await page.send()).toEqual(LOST);
      p.arrives();
      expect(p.chain.waiting.size).toBe(1);
    });

    // Catches: a payment in a block called over, and paid again, because the node that was asked for it is behind the one that counted.
    it('nor that another one took its number, from a node that doesn’t have it yet', async () => {
      const p = person();
      const page = await p.page();
      expect(await page.send()).toMatchObject({ ok: true });
      p.settle();
      p.chain.at.lies = null;
      expect(await page.send({ nonce: 0 })).toEqual({ ...LOST, look: p.wallet.address });
      p.chain.at.lies = undefined;
      expect(await page.send({ nonce: 0 })).toMatchObject({ ok: true });

      // Nor when that node finds it just then, however deep it is.
      for (let n = 0; n < 64; n += 1) p.chain.mine();
      p.chain.at.lies = null;
      const { read } = p.chain;
      p.chain.read = async (method, ...more) => {
        const said = await read(method, ...more);
        if (method === 'eth_getTransactionReceipt') p.chain.at.lies = undefined;
        return said;
      };
      expect(await page.send({ nonce: 0 })).toEqual({ ...LOST, look: p.wallet.address });
    });

    // Catches: "another one went in instead of it" from two looks, between which the last blocks were replaced and this very one went in.
    it('that another one took its number is read of blocks that lie on each other, and of everything that ever went in for this payment', async () => {
      const taken = async () => {
        const p = person();
        const page = await p.page();
        p.service.does = 'dies after';
        await phoneSends(p, { nonce: 0, value: 7n }).catch(() => null);
        p.service.does = 'takes';
        p.clock.now += 5 * MINUTE;
        await page.send({ value: '0x8' });
        expect(await page.send({ value: '0x8' })).toMatchObject({ ok: true });
        p.chain.mine();
        return { p, page };
      };
      const plain = await taken();
      plain.p.settle();
      expect(await plain.page.send({ nonce: 0 })).toEqual(NEVER_COMES);

      // Whichever of the blocks on it is another one than the one below says, nobody can be certain.
      for (const at of [1, 2, 3]) {
        const moved = await taken();
        moved.p.settle();
        const { read: before } = moved.p.chain;
        let looks = 0;
        moved.p.chain.read = async (method, ...more) =>
          method === 'eth_getBlockByNumber' && (looks += 1) === at
            ? { hash: `0x${'ee'.repeat(32)}`, parentHash: `0x${'dd'.repeat(32)}` }
            : before(method, ...more);
        expect(await moved.page.send({ nonce: 0 })).toEqual({ ...LOST, look: moved.p.wallet.address });
      }

      // One of two nodes behind one address is late: this very payment has a receipt there only when it is asked for once more.
      const late = await taken();
      late.p.settle();
      const { read: early } = late.p.chain;
      const [mine] = late.p.handed.map((raw) => viem.keccak256(raw as Raw));
      let asked = 0;
      late.p.chain.read = async (method, params, on) =>
        method === 'eth_getTransactionReceipt' && params[0] === mine && (asked += 1) > 1
          ? { transactionHash: mine, status: '0x1' }
          : early(method, params, on);
      expect(await late.page.send({ nonce: 0 })).toEqual({ ...LOST, look: late.p.wallet.address });
      expect(asked).toBe(2);

      const { p, page } = await taken();
      const { read } = p.chain;
      let turned = false;
      p.chain.read = async (method, ...more) => {
        if (method === 'eth_getBlockByNumber' && !turned) {
          turned = true;
          p.chain.turns();
          p.settle();
        }
        return read(method, ...more);
      };
      expect(await page.send({ nonce: 0 })).toEqual({ ...LOST, look: p.wallet.address });
      expect(viem.parseTransaction([...p.chain.mined.values()][0]!).value).toBe(7n);
      expect(await page.send({ nonce: 0 })).toMatchObject({ ok: true });
    });

    // Catches: a payment that arrives after somebody was told that nothing was sent, and who then pays again.
    describe('whoever hears that nothing was sent never finds it sent afterwards', () => {
      const turnedAway = { ok: false, failure: 'passkey', nothingSent: true };
      /** Another tab, the phone or this tab opened again: a page that knows nothing of the first one. */
      const elsewhere = async (p: ReturnType<typeof person>) => {
        const page = await p.page();
        return async () => {
          p.faults.passkey = async () => ({ ok: false, failure: 'passkey', nothingSent: true });
          const said = await page.send();
          p.faults.passkey = undefined;
          return said;
        };
      };

      it('one that was still on its way is turned away, and the next press for it goes', async () => {
        const p = person();
        const page = await p.page();
        p.service.does = 'is late';
        expect(await page.send()).toEqual(LOST);
        p.service.does = 'takes';
        expect(await (await elsewhere(p))()).toEqual(turnedAway);
        p.arrives();
        p.chain.mine();
        expect([p.chain.ever.size, p.notes()]).toEqual([0, []]);
        expect(await page.send()).toMatchObject({ ok: true });
        expect(p.chain.ever.size).toBe(1);
      });

      it('one that is confirmed or signed at this moment on the phone is turned away too', async () => {
        for (const at of ['passkey', 'count', 'sign'] as const) {
          const p = person();
          const phone = await p.page();
          vi.stubGlobal('navigator', {});
          let heard: unknown = null;
          const meanwhile = async () => {
            if (!heard) heard = await (await elsewhere(p))();
          };
          const { maySign } = p.door;
          if (at === 'passkey') p.faults.passkey = async () => (await meanwhile(), undefined);
          if (at === 'count') p.door.maySign = async (what) => (await meanwhile(), maySign(what));
          if (at === 'sign') p.door.maySign = async (what) => maySign(what).then(async (said) => (await meanwhile(), said));
          expect(await phone.send(), at).toEqual({ ok: false, failure: 'in_doubt', nothingSent: true });
          vi.unstubAllGlobals();
          expect(heard, at).toEqual(turnedAway);
          expect(p.chain.ever.size, at).toBe(0);
        }
      });

      it('nobody hears it while our service doesn’t say that it is closed', async () => {
        const p = person();
        p.service.does = 'is late';
        expect(await (await p.page()).send()).toEqual(LOST);
        p.service.does = 'takes';
        p.door.close = async () => null;
        expect(await (await elsewhere(p))()).toEqual(LOST);
      });
    });

    // Catches: a list that asks what became of a payment and so ends the press for it, while its passkey is on the screen.
    it('whoever only asks what became of it doesn’t end a press on the same device', async () => {
      const p = person();
      const page = await p.page();
      let goOn = () => {};
      const asked = new Promise<undefined>((done) => (goOn = () => done(undefined)));
      p.faults.passkey = () => asked;
      const press = page.send();
      await vi.waitFor(() => expect(p.steps).toEqual(['passkey']));
      expect(await page.became(p.wants())).toEqual(LOST);
      goOn();
      expect(await press).toMatchObject({ ok: true });
    });

    // Catches: "it never left" from a screen, about one that another device hands in a moment later.
    it('and says that it never left only after our service closed it', async () => {
      const p = person();
      const page = await p.page();
      const call = viem.keccak256(viem.stringToHex(callWords({ chainId: CHAIN, to: TO, value: 7n, data: '0xa9059cbb0001' })));
      await p.door.open(CHAIN, { id: crypto.randomUUID(), wallet: p.wallet.address, nonce: 0, call }, 0);
      p.service.away = true;
      expect(await page.became(p.wants())).toEqual(LOST);
      p.service.away = false;
      expect(p.rows().map(({ is }) => is)).toEqual(['open']);
      expect(await page.became(p.wants())).toMatchObject({ nothingSent: true });
      expect(p.rows().map(({ is }) => is)).toEqual(['closed', 'closed']);
      expect([p.passkey.asked(), p.counted.length, p.handed.length]).toEqual([0, 0, 0]);
    });

    // Catches: a page whose second part didn't load, and that then says of the phone's payment that it wasn't sent, or ends it.
    it('nor where the part that signs doesn’t load', async () => {
      const p = person();
      const { sendAsOwner } = await import('./owner-transaction');
      const press = () =>
        sendAsOwner(
          {
            read: p.chain.read,
            door: p.door,
            viem: () => Promise.reject(new Error('offline')),
            sign: () => Promise.reject(new Error('no')),
          },
          { address: p.wallet.address, walletId: p.wallet.providerWalletId },
          p.wants({ nonce: 0 }),
        );
      expect(await press()).toEqual({ ok: false, failure: 'down', nothingSent: true });
      const call = viem.keccak256(viem.stringToHex('something'));
      await p.door.open(CHAIN, { id: crypto.randomUUID(), wallet: p.wallet.address, nonce: 0, call }, 0);
      expect(await press()).toEqual(LOST);
      expect(p.rows().at(-2)).toMatchObject({ call, is: 'open' });
    });

    // Catches: "nothing was sent" about what another tab of this browser hands in at this very moment.
    it('nor while another tab sends', async () => {
      const p = person();
      const page = await p.page();
      vi.stubGlobal('navigator', {
        locks: { request: (_name: string, _how: object, work: (lock: null) => Promise<unknown>) => work(null) },
      });
      try {
        expect(await page.send()).toEqual(LOST);
      } finally {
        vi.unstubAllGlobals();
      }
      expect(p.passkey.asked()).toBe(0);
    });
    // Catches: "nothing was sent" that is read while the next press of the very same one is on its way out, here or in another tab.
    it.each(['page', 'tab'] as const)('nor of one that is pressed again on this %s before that answer was read', async (where) => {
      const p = person();
      const page = await p.page();
      const again = where === 'page' ? page : await p.page();
      const held = new Set<string>();
      vi.stubGlobal('navigator', {
        locks: {
          request: async (name: string, _how: object, work: (lock: object | null) => Promise<unknown>) => {
            if (held.has(name)) return work(null);
            held.add(name);
            return work({}).finally(() => held.delete(name));
          },
        },
      });
      try {
        let [goOn, read] = [() => {}, () => {}];
        const first = new Promise<undefined>((done) => (goOn = () => done(undefined)));
        const answer = new Promise<undefined>((done) => (read = () => done(undefined)));
        const { close } = p.door;
        let isClosed = false;
        p.faults.passkey = () => first;
        p.door.close = async (...one) => {
          const said = await close(...one);
          isClosed = true;
          await answer;
          return said;
        };
        const other = page.send({ value: '0x8' });
        const one = page.send({ value: '0x9' });
        await vi.waitFor(() => expect(isClosed).toBe(true));
        p.faults.passkey = undefined;
        goOn();
        expect(await other).toMatchObject({ ok: true });
        expect(await again.send({ value: '0x9' })).toEqual(LOST);
        read();
        expect(await one).toEqual({ ok: false, failure: 'in_doubt', nothingSent: true });
        expect(p.handed).toHaveLength(1);
      } finally {
        vi.unstubAllGlobals();
      }
    });
  });

  it('pays no more than twice the going price, and what the wallet has is enough for what it promises', async () => {
    const p = person();
    p.chain.at.has = 7n + 75_000n * 1_500_000_000n;
    await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants());
    const went = viem.parseTransaction(p.handed[0] as Raw);
    expect(went.maxFeePerGas).toBe(1_500_000_000n);
    expect(went.gas! * went.maxFeePerGas! + 7n).toBeLessThanOrEqual(p.chain.at.has);
  });

  // Catches: twice the most that anybody has to pay, because only the going price was held against it.
  it('and never promises more than a tenth of an ETH in all, also where the price could double', async () => {
    const p = person();
    p.chain.at.gas = 60_000n;
    p.chain.at.price = 10n ** 12n;
    expect(await (await p.page()).send()).toMatchObject({ ok: true });
    const went = viem.parseTransaction(p.handed[0] as Raw);
    expect(went.gas! * went.maxFeePerGas!).toBeLessThanOrEqual(10n ** 17n);
    expect(went.maxFeePerGas!).toBeGreaterThanOrEqual(p.chain.at.price);
  });

  // Catches: "at most" on a review that the wallet doesn't hold.
  it('signs nothing above what the person read as the most, and nothing where that can’t be read', async () => {
    const p = person();
    const page = await p.page();
    const wei = 75_000n * 1_200_000_000n;
    for (const ceiling of ['', '0.1', String(wei)])
      expect(await page.send({ ceiling })).toMatchObject({ failure: 'refused', nothingSent: true });
    expect(await page.send({ ceiling: hex(75_000n * p.chain.at.price - 1n) })).toMatchObject({ failure: 'fee_rose', nothingSent: true });
    expect(p.passkey.asked()).toBe(0);
    expect(await page.send({ ceiling: hex(wei) })).toMatchObject({ ok: true });
    const went = viem.parseTransaction(p.handed[0] as Raw);
    expect(went.gas! * went.maxFeePerGas!).toBe(wei);
  });

  describe('more is offered for one that the network leaves waiting', () => {
    const hangs = async () => {
      const p = person();
      const page = await p.page();
      const first = await page.send();
      if (!first.ok) throw new Error(first.failure);
      p.chain.at.price *= 5n;
      p.chain.mine();
      expect(p.chain.mined.size, 'too dear for it now').toBe(0);
      return { p, page, first: first.data.hash };
    };
    const raise = (p: ReturnType<typeof person>) => ({ nonce: 0, raise: true as const, ceiling: hex(150_000n * p.chain.at.price) });

    it('under the same number, so it is paid once', async () => {
      const { p, page, first } = await hangs();
      const more = await page.send(raise(p));
      expect(more).toMatchObject({ ok: true });
      const [old, now] = p.handed.map((raw) => viem.parseTransaction(raw as Raw));
      expect([now!.nonce, now!.to, now!.value, now!.data]).toEqual([old!.nonce ?? 0, old!.to, old!.value, old!.data]);
      expect(now!.gas! * now!.maxFeePerGas!).toBeLessThanOrEqual(150_000n * p.chain.at.price);
      p.settle();
      expect([...p.chain.mined.keys()]).toEqual([more.ok && more.data.hash]);
      expect(p.chain.take(p.handed[0]!), 'the first one can’t follow').toBe('nonce too low');
      expect(first).not.toBe([...p.chain.mined.keys()][0]);
      expect(await page.became(p.wants({ nonce: 0 }))).toEqual(more);
    });

    // Catches: a passkey asked for, or a second payment, when the first one went in a moment before the press.
    it('one that went in meanwhile is the answer, and nothing is signed', async () => {
      const { p, page, first } = await hangs();
      p.chain.at.price /= 5n;
      p.chain.mine();
      expect(await page.send(raise(p))).toEqual({ ok: true, data: { hash: first } });
      expect([p.passkey.asked(), p.handed.length, p.chain.mined.size]).toEqual([1, 1, 1]);
    });
    it('also when it goes in while the passkey is asked', async () => {
      const { p, page, first } = await hangs();
      p.faults.passkey = async () => {
        p.chain.at.price /= 5n;
        p.chain.mine();
        return undefined;
      };
      await page.send(raise(p));
      p.settle();
      expect([...p.chain.mined.keys()]).toEqual([first]);
      expect(await page.became(p.wants({ nonce: 0 }))).toEqual({ ok: true, data: { hash: first } });
    });
    it('when the answer is lost, another press for it is still the same payment', async () => {
      const { p, page } = await hangs();
      p.service.does = 'dies after';
      await page.send(raise(p));
      p.service.does = 'takes';
      await page.send(raise(p));
      await (await p.page()).send(raise(p));
      p.settle();
      expect([p.chain.mined.size, p.chain.waiting.size]).toEqual([1, 0]);
      expect(new Set(p.handed.map((raw) => viem.parseTransaction(raw as Raw).nonce ?? 0))).toEqual(new Set([0]));
    });
    it('says why nothing more was offered, and the first one goes on waiting', async () => {
      const { p, page, first } = await hangs();
      expect(await page.send({ ...raise(p), ceiling: hex(75_000n * p.chain.at.price - 1n) })).toEqual({ ...LOST, unraised: 'fee_rose' });
      p.faults.passkey = async () => ({ ok: false, failure: 'passkey' });
      expect(await page.send(raise(p))).toEqual({ ...LOST, unraised: 'passkey' });
      expect([p.handed.length, [...p.chain.waiting.keys()]]).toEqual([1, [first]]);
    });
    it('never sends one that wasn’t out', async () => {
      const p = person();
      expect(await (await p.page()).send({ raise: true })).toMatchObject({ failure: 'replaced', nothingSent: true });
      expect([p.passkey.asked(), p.handed.length]).toEqual([0, 0]);
    });
  });

  it('keeps no stamp and no signed transaction in what it says or in what our service notes', async () => {
    const p = person();
    p.service.does = 'is late';
    const said = await (await p.page()).send();
    p.arrives();
    const stamp = JSON.parse(p.requests[0]!.init.headers['X-Stamp-WebAuthn']!);
    const kept = JSON.stringify([said, p.notes()], (_, value: unknown) => (typeof value === 'bigint' ? String(value) : value));
    for (const secret of [stamp.signature, stamp.authenticatorData, p.handed[0]!, p.handed[0]!.slice(4)])
      expect(kept).not.toContain(secret);
  });

  it('without a way to our service it says so and asks for no passkey', async () => {
    const p = person();
    const client = ownerProviderClient({ wallet: p.wallet, assert: p.passkey.assert, read: p.chain.read });
    expect(await client.sendTransaction(p.wallet.providerWalletId, p.wants())).toEqual({
      ok: false,
      failure: 'unsupported',
    });
    expect(p.passkey.asked()).toBe(0);
  });

  it('as a wallet in the browser it takes the number of whoever keeps a book, and tells its errors in words', async () => {
    const p = person();
    const client = await p.page();
    p.chain.at.latest = 3;
    const tx = { from: p.wallet.address, to: TO, data: '0x', value: '0x1' };
    const read: NodeRead = async (method, params, chainId) =>
      method === 'eth_chainId' ? hex(chainId) : p.chain.read(method, params, chainId);
    const asked = embeddedProvider({
      client: { ...client, read },
      walletId: p.wallet.providerWalletId,
      address: p.wallet.address,
      authorised: true,
      chainId: CHAIN,
    });
    await expect(asked.request({ method: 'eth_sendTransaction', params: [{ ...tx, nonce: '0x4' }] })).rejects.toMatchObject({
      code: -32602,
    });
    expect(await asked.request({ method: 'eth_sendTransaction', params: [{ ...tx, nonce: '0x3' }] })).toBe(
      viem.keccak256(p.handed[0] as Raw),
    );
    p.chain.mine();
    p.chain.at.has = 0n;
    await expect(asked.request({ method: 'eth_sendTransaction', params: [tx] })).rejects.toMatchObject({
      message: 'The wallet has too little ETH there for the network’s fee. Nothing was sent.',
    });
  });
});

describe('what our service answers, and what the wallet makes of it', () => {
  const HASH = `0x${'ab'.repeat(32)}`;
  const answers = (status: number, body: unknown) =>
    createEmbeddedWalletApi(
      createApiClient({
        fetch: async () => {
          if (status === 0) throw new TypeError('Failed to fetch');
          return new Response(typeof body === 'string' ? body : JSON.stringify(body), {
            status,
            headers: { 'content-type': 'application/json' },
          });
        },
      } as never),
    ).door;
  const refusal = (httpStatus: number, code: string, intafacedCode?: string) => ({
    error: {
      message: 'no',
      code: -32000,
      data: { code, httpStatus, path: 'x', ...(intafacedCode ? { intafacedCode, cause: { code: intafacedCode } } : {}) },
    },
  });

  it('only a reason given in so many words is a no; everything else may be on its way', async () => {
    const said = (status: number, body: unknown) => answers(status, body).handIn(CHAIN, crypto.randomUUID(), '0x02c0');
    expect(await said(200, { result: { data: { hash: HASH } } })).toEqual({ is: 'sent' });
    expect(await said(403, refusal(403, 'FORBIDDEN', 'wallet.send_real_network'))).toEqual({ is: 'no', failure: 'real_network' });
    expect(await said(400, refusal(400, 'BAD_REQUEST', 'wallet.send_refused'))).toEqual({ is: 'no', failure: 'chain' });
    expect(await said(409, refusal(409, 'CONFLICT', 'wallet.send_closed'))).toEqual({ is: 'no', failure: 'in_doubt' });
    expect(await said(503, refusal(503, 'SERVICE_UNAVAILABLE', 'wallet.node_down'))).toEqual({ is: 'no', failure: 'down' });
    expect(await said(429, refusal(429, 'TOO_MANY_REQUESTS', 'wallet.send_too_many'))).toEqual({ is: 'no', failure: 'busy' });
    for (const [status, body] of [
      [0, ''],
      [500, refusal(500, 'INTERNAL_SERVER_ERROR')],
      [502, 'bad gateway'],
      [504, ''],
      [200, 'not json'],
      [200, { result: { data: {} } }],
    ] as const)
      expect(await said(status, body), `${status} ${JSON.stringify(body).slice(0, 40)}`).toEqual({ is: 'unknown' });
  });

  it('has something signed only after a clear yes', async () => {
    const may = (status: number, body: unknown) => answers(status, body).maySign({ what: 'message', message: 'mine' });
    expect(await may(200, { result: { data: { counted: true } } })).toBeNull();
    expect(await may(429, refusal(429, 'TOO_MANY_REQUESTS', 'wallet.paid_signatures_spent'))).toBe('share_used');
    expect(await may(429, refusal(429, 'TOO_MANY_REQUESTS', 'wallet.paid_signatures_gone'))).toBe('spent');
    expect(await may(403, refusal(403, 'FORBIDDEN', 'wallet.send_real_network'))).toBe('real_network');
    expect(await may(500, refusal(500, 'INTERNAL_SERVER_ERROR'))).toBe('down');
    expect(await may(0, '')).toBe('down');
  });
});
