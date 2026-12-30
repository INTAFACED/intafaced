import { describe, expect, it, vi } from 'vitest';
import * as viem from 'viem';
import * as accounts from 'viem/accounts';
import { standInOwnerProvider, standInPasskey } from '../../../../../../tooling/scripts/stand-in-owner-provider.mjs';
import { createApiClient } from '../../../shared/api';
import { embeddedProvider } from './embedded-provider';
import { createEmbeddedWalletApi } from './embedded-wallet-api';
import { waitsWords } from './owner-words';
import { CHAIN, hex, network, ourService, TO, type Raw } from './owner-transaction.testkit';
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
  const { service, door, counted, handed, notes, arrives } = ourService(chain, wallet.address, now);
  const faults: { passkey?: () => Promise<ClientResult<never>> | undefined; wait?: () => void } = {};
  const bodies: string[] = [];
  const requests: Array<{ url: string; init: { headers: Record<string, string>; body: string } }> = [];
  /** A new one is what a fresh page has: everything the last one had in memory is gone. */
  const page = async () => {
    vi.resetModules();
    const [fresh, { withNumberBack }, { walletOf }] = await Promise.all([
      import('./provider-client'),
      import('./owner-transaction'),
      import('./leaving'),
    ]);
    const client = fresh.ownerProviderClient({
      wallet,
      assert: async (challenge) => {
        steps.push('passkey');
        return (await faults.passkey?.()) ?? passkey.assert(challenge);
      },
      read: withNumberBack(
        (...one) => chain.read(...one),
        (chainId) => door.handedIn(chainId),
        now,
      ),
      door: {
        handedIn: (chainId) => door.handedIn(chainId),
        handIn: (chainId, signed) => door.handIn(chainId, signed),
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
    return {
      ...client,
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
const LOST = { ok: false, failure: 'down' };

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
      gas: 60_000n,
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
      ['gas', { gas: 60_001n }],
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
      expect(await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants()), String(answer)).toMatchObject({
        failure: 'not_as_shown',
        nothingSent: true,
      });
      expect(p.handed, String(answer)).toEqual([]);
    }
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
      expect([p.passkey.asked(), p.chain.waiting.size]).toEqual([1, 0]);
    });

    // Catches: a wallet that never sends again, because a transaction that never comes is waited for without an end.
    it('after five minutes something else may take its number, dearer, never the next, and that is said first', async () => {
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
      expect(instead!.maxFeePerGas! * 10n).toBeGreaterThanOrEqual(old!.maxFeePerGas! * 11n);
      // Both are remembered, and only one of them can be in a block.
      expect(p.notes()).toHaveLength(2);
      p.settle();
      expect(p.chain.take(p.handed[0]!)).toBe('nonce too low');
      expect(p.chain.mined.size).toBe(1);
      expect(await page.send({ nonce: 0 }), 'whoever still asks for the first one').toEqual({
        ok: false,
        failure: 'replaced',
        nothingSent: true,
      });
    });

    it('one that the network has but no block takes gives its number back too, to whoever wasn’t told that it is sent', async () => {
      const p = person();
      const first = await p.page();
      expect(await first.send()).toMatchObject({ ok: true });
      p.chain.at.price = 9n * 10n ** 9n;
      p.chain.mine();
      const pending = (page: typeof first) => page.read('eth_getTransactionCount', [p.wallet.address, 'pending'], CHAIN);
      expect(await pending(first)).toBe('0x1');
      p.clock.now += 5 * MINUTE;
      // Catches: the number of one that this page called sent, given to the next one, which would push it out.
      expect(await pending(first), 'what comes next stands behind it').toBe('0x1');
      const page = await p.page();
      expect(await pending(page)).toBe('0x0');
      expect(await page.read('eth_getTransactionCount', [TO, 'pending'], CHAIN), 'of nobody else’s wallet').toBe('0x1');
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
      expect(await page.send(), 'it may still arrive').toEqual(LOST);
      const since = p.clock.now;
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
      p.settle();
      expect(await page.send({ nonce: 0 })).toEqual({ ok: false, failure: 'replaced', nothingSent: true });
    });

    // Catches: a tab that hands in the same stale one for ever.
    it('when the fee rose, the same thing is signed once more under the same number', async () => {
      const { p, page } = await doubt();
      p.chain.at.price = 5n * 10n ** 9n;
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
      expect(await page.send({ nonce: 0 })).toEqual(LOST);
      p.settle();
      expect(await page.send({ nonce: 0 })).toEqual({ ok: false, failure: 'replaced', nothingSent: true });
    });
  });

  it('one that is sent doesn’t hold up the next one of the same page', async () => {
    const p = person();
    const page = await p.page();
    expect(await page.send()).toMatchObject({ ok: true });
    expect(await page.send({ nonce: 1, value: '0x8' })).toMatchObject({ ok: true });
    // The very same again a moment later is more likely a second click than a second wish, so it waits for the first to be in a block.
    expect(await page.send({ nonce: 2 })).toMatchObject({ failure: 'in_doubt', waits: { to: TO } });
    p.chain.mine();
    expect(await page.send({ nonce: 2 })).toMatchObject({ ok: true });
    p.chain.mine();
    expect(p.chain.mined.size).toBe(3);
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
      p.service.does = 'dies before';
      expect(await page.send()).toEqual(LOST);
      expect(p.passkey.asked(), 'the same person still has it').toBe(1);
      p.arrives();
      p.chain.forget();
      page.walletOf(null);
      page.walletOf('alice');
      p.service.does = 'takes';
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
          const { handedIn } = p.door;
          p.door.handedIn = (chainId) => (leave(), handedIn(chainId));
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
            expect(await page.send()).toEqual({ ok: false, failure: 'refused', nothingSent: true });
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
          for (const said of await Promise.all(asked)) expect(said).toEqual({ ok: false, failure: 'refused', nothingSent: true });
          expect([p.steps, p.handed]).toEqual([[], []]);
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
    expect(both.find((one) => !one.ok)).toEqual({ ok: false, failure: 'in_doubt', nothingSent: true });
    expect([p.passkey.asked(), p.chain.waiting.size]).toEqual([1, 1]);
  });

  it('the same request again while the provider is silent is one signature; no answer at all means nothing left', async () => {
    const p = person();
    let silent = 2;
    p.provider.faults.before = () => (silent-- > 0 ? { status: 502, body: {} } : null);
    expect(await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants())).toMatchObject({ ok: true });
    expect([new Set(p.bodies).size, p.bodies.length, p.passkey.asked(), p.provider.signatures()]).toEqual([1, 3, 1, 1]);

    const lost = person();
    // It signed, and each answer is lost on the way.
    lost.provider.faults.spoil = () => ({ status: 'ACTIVITY_STATUS_PENDING' });
    expect(await (await lost.page()).sendTransaction(lost.wallet.providerWalletId, lost.wants())).toEqual({
      ok: false,
      failure: 'down',
      nothingSent: true,
    });
    expect([lost.provider.signatures(), lost.handed.length]).toEqual([1, 0]);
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
    expect(await why((p) => (p.service.does = 'refuses'))).toBe('chain');
    expect(await why(() => {}, { nonce: 5 })).toBe('chain');
    expect(await why(() => {}, { to: '0x12' })).toBe('refused');
    expect(await why((p) => (p.provider.faults.before = () => ({ status: 429, body: { message: 'rate limited' } })))).toBe('busy');
    expect(
      await why(
        (p) => (p.provider.faults.before = () => ({ status: 429, body: { message: 'this organization is over its allotted quota' } })),
      ),
    ).toBe('spent');
    expect(await why((p) => (p.provider.faults.before = () => ({ status: 401, body: {} })))).toBe('refused');
  });

  // Catches: "nothing was sent" after a new sign-in, about something that went out before it.
  it('says that nothing left only once our service said what is out', async () => {
    const p = person();
    const page = await p.page();
    p.service.away = true;
    expect(await page.sendTransaction(p.wallet.providerWalletId, p.wants())).toEqual({ ok: false, failure: 'down' });
    p.service.away = false;
    p.service.may = 'share_used';
    expect(await page.sendTransaction(p.wallet.providerWalletId, p.wants())).toMatchObject({ failure: 'share_used', nothingSent: true });
    p.service.away = true;
    expect(await page.sendTransaction(p.wallet.providerWalletId, p.wants())).toMatchObject({ failure: 'down', nothingSent: true });
    expect(p.chain.ever.size).toBe(0);
  });

  it('pays no more than twice the going price, and what the wallet has is enough for what it promises', async () => {
    const p = person();
    p.chain.at.has = 7n + 60_000n * 1_500_000_000n;
    await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants());
    const went = viem.parseTransaction(p.handed[0] as Raw);
    expect(went.maxFeePerGas).toBe(1_500_000_000n);
    expect(went.gas! * went.maxFeePerGas! + 7n).toBeLessThanOrEqual(p.chain.at.has);
  });

  // Catches: twice the most that anybody has to pay, because only the going price was held against it.
  it('and never promises more than a tenth of an ETH in all, also where the price could double', async () => {
    const p = person();
    p.chain.at.gas = 80_000n;
    p.chain.at.price = 10n ** 12n;
    expect(await (await p.page()).send()).toMatchObject({ ok: true });
    const went = viem.parseTransaction(p.handed[0] as Raw);
    expect(went.gas! * went.maxFeePerGas!).toBeLessThanOrEqual(10n ** 17n);
    expect(went.maxFeePerGas!).toBeGreaterThanOrEqual(p.chain.at.price);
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
      nothingSent: true,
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
    const said = (status: number, body: unknown) => answers(status, body).handIn(CHAIN, '0x02c0');
    expect(await said(200, { result: { data: { hash: HASH } } })).toEqual({ is: 'sent' });
    expect(await said(403, refusal(403, 'FORBIDDEN', 'wallet.send_real_network'))).toEqual({ is: 'no', failure: 'real_network' });
    expect(await said(400, refusal(400, 'BAD_REQUEST', 'wallet.send_refused'))).toEqual({ is: 'no', failure: 'chain' });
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
    const may = (status: number, body: unknown) => answers(status, body).maySign({ what: 'message', hash: HASH });
    expect(await may(200, { result: { data: { counted: true } } })).toBeNull();
    expect(await may(429, refusal(429, 'TOO_MANY_REQUESTS', 'wallet.paid_signatures_spent'))).toBe('share_used');
    expect(await may(429, refusal(429, 'TOO_MANY_REQUESTS', 'wallet.paid_signatures_gone'))).toBe('spent');
    expect(await may(403, refusal(403, 'FORBIDDEN', 'wallet.send_real_network'))).toBe('real_network');
    expect(await may(500, refusal(500, 'INTERNAL_SERVER_ERROR'))).toBe('down');
    expect(await may(0, '')).toBe('down');
  });
});
