import { describe, expect, it, vi } from 'vitest';
import * as viem from 'viem';
import * as accounts from 'viem/accounts';
import { standInOwnerProvider, standInPasskey } from '../../../../../../tooling/scripts/stand-in-owner-provider.mjs';
import { embeddedProvider } from './embedded-provider';
import type { NoteBox, WalletDoor } from './owner-transaction';
import { ownerProviderClient, type NodeRead, type WalletTransaction } from './provider-client';

const CHAIN = 11155111;
const TO = '0x3333333333333333333333333333333333333333';
const hex = (value: bigint | number): `0x${string}` => `0x${value.toString(16)}`;
type Raw = `0x02${string}`;

/** A network with one account that matters. It keeps to what every network does: one transaction for a number, and the same one twice is once. */
function network() {
  const mined = new Map<string, Raw>();
  const waiting = new Map<string, Raw>();
  const at = {
    latest: 0,
    price: 10n ** 9n,
    tip: (10n ** 8n) as bigint | null,
    gas: 50_000n as bigint | null,
    has: 10n ** 18n,
    dead: false,
  };
  const asked: string[] = [];
  const read: NodeRead = async (method, params, chainId) => {
    asked.push(method);
    if (at.dead || chainId !== CHAIN) return null;
    if (method === 'eth_getTransactionCount') return hex(params[1] === 'pending' ? at.latest + waiting.size : at.latest);
    if (method === 'eth_getTransactionReceipt') return mined.has(String(params[0])) ? { status: '0x1' } : null;
    if (method === 'eth_estimateGas') return at.gas === null ? null : hex(at.gas);
    if (method === 'eth_gasPrice') return hex(at.price);
    if (method === 'eth_maxPriorityFeePerGas') return at.tip === null ? null : hex(at.tip);
    if (method === 'eth_getBalance') return hex(at.has);
    return null;
  };
  return {
    at,
    asked,
    read,
    mined,
    waiting,
    take(raw: string) {
      const hash = viem.keccak256(raw as Raw);
      if (mined.has(hash) || waiting.has(hash)) return;
      if ((viem.parseTransaction(raw as Raw).nonce ?? 0) !== at.latest + waiting.size) throw new Error('nonce');
      waiting.set(hash, raw as Raw);
    },
    mine() {
      for (const [hash, raw] of waiting) mined.set(hash, raw);
      at.latest += waiting.size;
      waiting.clear();
    },
  };
}

function memory(): NoteBox & { all: Map<string, string> } {
  const all = new Map<string, string>();
  return {
    all,
    getItem: (key) => all.get(key) ?? null,
    setItem: (key, value) => void all.set(key, value),
    removeItem: (key) => void all.delete(key),
  };
}

function person() {
  const passkey = standInPasskey();
  const provider = standInOwnerProvider({ viem, accounts });
  const wallet = provider.join(passkey);
  const chain = network();
  const box = memory();
  const counted: string[] = [];
  const handed: string[] = [];
  /** What our service does with it: takes it, turns it away, takes it and says nothing, or says nothing. */
  const service = {
    does: 'takes' as 'takes' | 'refuses' | 'dies after' | 'dies before',
    may: null as Awaited<ReturnType<WalletDoor['maySign']>>,
  };
  const door: WalletDoor = {
    async maySign(_chain, unsigned) {
      counted.push(unsigned);
      return service.may;
    },
    async handIn(_chain, signed) {
      handed.push(signed);
      if (service.does === 'refuses') return { is: 'no', failure: 'chain' };
      if (service.does === 'dies before') return { is: 'unknown' };
      chain.take(signed);
      return service.does === 'takes' ? { is: 'sent' } : { is: 'unknown' };
    },
  };
  const bodies: string[] = [];
  const requests: Array<{ url: string; init: { headers: Record<string, string>; body: string } }> = [];
  /** A new one is what a fresh page has: everything the last one had in memory is gone. */
  const page = async () => {
    vi.resetModules();
    const fresh = await import('./provider-client');
    return fresh.ownerProviderClient({
      wallet,
      assert: passkey.assert,
      read: chain.read,
      door,
      box,
      wait: async () => {},
      fetch: async (url, init) => {
        requests.push({ url, init });
        bodies.push(init.body);
        const said = await provider.submit(url.split('/submit/')[1]!, init.headers['X-Stamp-WebAuthn']!, init.body);
        return new Response(JSON.stringify(said.body), { status: said.status });
      },
    });
  };
  const wants = (over: Partial<WalletTransaction> = {}): WalletTransaction => ({
    chainId: CHAIN,
    to: TO,
    data: '0xa9059cbb0001',
    value: '0x7',
    nonce: chain.at.latest,
    ...over,
  });
  return { passkey, provider, wallet, chain, box, counted, handed, service, door, bodies, requests, page, wants };
}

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
    expect(p.counted).toEqual([viem.keccak256(`0x${request.parameters.unsignedTransaction}`)]);
    expect([...p.box.all.keys()]).toEqual([]);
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
      expect([p.handed, [...p.box.all]], what).toEqual([[], []]);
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

  it('when it went in and only the answer was lost, says so once it stands there, and sends no second one', async () => {
    const p = person();
    p.service.does = 'dies after';
    const lost = await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants());
    expect(lost).toEqual({ ok: false, failure: 'down' });
    const [hash] = p.chain.waiting.keys();
    // A new page, the same press: it waits there under that number.
    expect(await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants())).toEqual({ ok: true, data: { hash } });
    p.chain.mine();
    // Whoever kept the number asks with it again, and hears of the one that stands.
    expect(await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants({ nonce: 0 }))).toEqual({ ok: true, data: { hash } });
    expect([p.passkey.asked(), p.provider.signatures(), p.chain.mined.size, new Set(p.handed).size]).toEqual([1, 1, 1, 1]);
  });

  it('after a doubt takes no new number until the network settled the old one', async () => {
    const p = person();
    p.service.does = 'dies before';
    await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants());
    p.service.does = 'takes';
    const doubt = { ok: false, failure: 'in_doubt', nothingSent: true };
    const page = await p.page();
    expect(await page.sendTransaction(p.wallet.providerWalletId, p.wants({ nonce: 1 }))).toEqual(doubt);
    expect(p.passkey.asked()).toBe(1);
    // The same number again can only be in once, whichever of the two the network takes.
    expect(await page.sendTransaction(p.wallet.providerWalletId, p.wants())).toMatchObject({ ok: true });
    expect(p.chain.waiting.size).toBe(1);
    // Something else under the number that waits there now would push it out.
    expect(await page.sendTransaction(p.wallet.providerWalletId, p.wants({ value: '0x8' }))).toEqual(doubt);
    p.chain.mine();
    expect(await page.sendTransaction(p.wallet.providerWalletId, p.wants({ value: '0x8' }))).toMatchObject({ ok: true });
    expect(p.chain.mined.size + p.chain.waiting.size).toBe(2);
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

  it('pays no more than twice the going price, and what the wallet has is enough for what it promises', async () => {
    const p = person();
    p.chain.at.has = 7n + 60_000n * 1_500_000_000n;
    await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants());
    const went = viem.parseTransaction(p.handed[0] as Raw);
    expect(went.maxFeePerGas).toBe(1_500_000_000n);
    expect(went.gas! * went.maxFeePerGas! + 7n).toBeLessThanOrEqual(p.chain.at.has);
  });

  it('keeps no stamp and no signed transaction in the browser or in what it says', async () => {
    const p = person();
    p.service.does = 'dies before';
    const said = await (await p.page()).sendTransaction(p.wallet.providerWalletId, p.wants());
    const stamp = JSON.parse(p.requests[0]!.init.headers['X-Stamp-WebAuthn']!);
    const kept = JSON.stringify([said, [...p.box.all]]);
    for (const secret of [stamp.signature, stamp.authenticatorData, p.handed[0]!, p.handed[0]!.slice(4)])
      expect(kept).not.toContain(secret);
    expect(JSON.parse([...p.box.all.values()][0]!)).toEqual({
      nonce: 0,
      hash: viem.keccak256(p.handed[0] as Raw),
      call: expect.any(String),
    });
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
