import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GAS_SPONSOR_UNSET, type ProtocolEmbeddedWalletProvider } from '@intafaced/contracts/protocol-embedded-wallet';
import { embeddedWalletClient, ownerProviderClient } from './provider-client';
import { testProviderClient } from './test-provider-client';
import { createEmbeddedWalletApi, readSharedEmbeddedStatus, type EmbeddedWalletApi } from './embedded-wallet-api';
import { walletMaker } from './make-wallet';
import type { ApiClient } from '../../../shared/api';

const TEST: ProtocolEmbeddedWalletProvider = {
  id: 'test',
  displayName: 'TEST wallet provider',
  test: true,
  capabilities: { export: true, recovery: true },
};
const PASSKEY = { credentialId: 'Y3JlZA', publicKey: 'cHVi', algorithm: -7 as const };
const ASSERTION = { credentialId: 'Y3JlZA', clientDataJSON: 'e30', authenticatorData: 'AA', signature: 'AA' };

// Catches: a wallet that our service made after the app stopped waiting, told as "Nothing was made" (seen on the beta, #16713).
describe('#16713 the answer to making a wallet is lost', () => {
  afterEach(() => void vi.useRealTimers());
  const WALLET = {
    address: '0x1111111111111111111111111111111111111111',
    providerWalletId: 'w-1',
    provider: 'test' as const,
    idempotencyKey: 'wallet:TEST-person',
    createdAt: '2026-12-23T03:58:56.000Z',
    test: true,
    holdsKey: false as const,
  };
  const gasSponsor = { set: false as const, code: GAS_SPONSOR_UNSET };
  function service(madeAfterMs: number) {
    vi.useFakeTimers();
    const passkeys: unknown[] = [];
    let madeAt = Infinity;
    const embedded: Pick<EmbeddedWalletApi, 'status' | 'create'> = {
      status: async () => ({ ok: true, data: { provider: TEST, wallet: Date.now() >= madeAt ? WALLET : null, gasSponsor } }),
      create: async (passkey) => {
        passkeys.push(passkey);
        madeAt = Math.min(madeAt, Date.now() + madeAfterMs);
        return { ok: false, reason: 'uncertain', message: 'No answer' };
      },
    };
    const make = walletMaker(() => ownerProviderClient({ create: async () => ({ ok: true, data: PASSKEY }) }));
    const press = async () => {
      const result = make(embedded);
      await vi.advanceTimersByTimeAsync(40_000);
      return result;
    };
    return { press, passkeys };
  }

  it('finds the wallet our service made in the meantime, and carries on with it', async () => {
    const { press, passkeys } = service(12_000);
    expect(await press()).toEqual({ status: 'made', wallet: WALLET, provider: TEST, before: false });
    expect(passkeys).toEqual([PASSKEY]);
  });

  it('says it does not know while no wallet shows, and the next press takes the one that was made', async () => {
    const { press, passkeys } = service(60_000);
    const first = await press();
    if (first.status !== 'refused') throw new Error(`expected no answer, got ${first.status}`);
    expect(first.failure).toMatchObject({ ok: false, reason: 'uncertain' });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await press()).toEqual({ status: 'made', wallet: WALLET, provider: TEST, before: false });
    expect(passkeys).toEqual([PASSKEY]);
  });
});

describe('the TEST provider client', () => {
  // Catches: a wallet made at the owner's provider whose client reads nothing, so Wallet, Money and Home show its balances unread; the client's read returns unknown, so types pass it.
  it('#15498 a wallet made at the owner’s provider reads its chain through our node; a node error or refusal reads as nothing', async () => {
    const OWNER: ProtocolEmbeddedWalletProvider = {
      id: 'turnkey',
      displayName: 'your wallet provider',
      test: false,
      capabilities: { export: false, recovery: false },
    };
    const address = '0x1111111111111111111111111111111111111111';
    const asked: unknown[] = [];
    const answers: unknown[] = [
      { ok: true, data: { chainId: 421614, result: '0x2386f26fc10000', error: null } },
      { ok: true, data: { chainId: 421614, result: null, error: { code: 3, message: 'execution reverted' } } },
      { ok: false, reason: 'error', code: 'wallet.node_unset', message: '' },
    ];
    const call = async (record: { name: string }, input: unknown) => {
      asked.push([record.name, input]);
      return answers.shift();
    };
    const api = { call } as Pick<ApiClient, 'call'>;
    const client = embeddedWalletClient(OWNER, { address, providerWalletId: 'org/w' }, createEmbeddedWalletApi(api).read);
    expect(await client?.read('eth_getBalance', [address, 'latest'], 421614)).toBe('0x2386f26fc10000');
    expect(asked).toEqual([['protocol.embeddedWallet.read', { chainId: 421614, method: 'eth_getBalance', params: [address, 'latest'] }]]);
    // Null would mean that the node says there is nothing, and nobody said that.
    expect(await client?.read('eth_call', [{ to: address, data: '0x' }, 'latest'], 421614)).toBeUndefined();
    expect(await client?.read('eth_chainId', [], 421614)).toBeUndefined();
  });

  it('planted faults: a passkey that does not pass, a provider that does not answer or refuses, signs nothing', async () => {
    const calls: string[] = [];
    const record = (status: number, body: unknown) => async (path: string) => {
      calls.push(path);
      return path === 'challenge' ? { status: 200, body: { challenge: 'Y2g', allowCredentials: [] } } : { status, body };
    };
    const noPasskey = testProviderClient({ post: record(200, {}), assert: async () => ({ ok: false, failure: 'passkey' }) });
    expect(await noPasskey.signMessage('w1', 'm')).toEqual({ ok: false, failure: 'passkey' });
    expect(calls).toEqual(['challenge']);
    const down = testProviderClient({ post: async () => null, assert: async () => ({ ok: true, data: ASSERTION }) });
    expect(await down.signMessage('w1', 'm')).toEqual({ ok: false, failure: 'down', nothingSent: true });
    const unreachable = testProviderClient({
      post: record(502, { error: 'provider_unreachable' }),
      ticketFor: async () => 'TEST-ticket',
      assert: async () => ({ ok: true, data: ASSERTION }),
    });
    expect(await unreachable.exportKey('w1')).toEqual({ ok: false, failure: 'down' });
    const refused = testProviderClient({
      post: record(403, { error: 'assertion_invalid' }),
      assert: async () => ({ ok: true, data: ASSERTION }),
    });
    expect(await refused.signMessage('w1', 'm')).toEqual({ ok: false, failure: 'refused' });
  });

  it('J-dex-protocol-08 #9 an export the provider already gave out fails spent, before any passkey prompt or with no key', async () => {
    let prompts = 0;
    const assert = async () => {
      prompts += 1;
      return { ok: true as const, data: ASSERTION };
    };
    const spent = { status: 410, body: { error: 'export_spent', exportedAt: '2026-11-10T00:00:00.000Z' } };
    const atChallenge = testProviderClient({ post: async () => spent, assert });
    expect(await atChallenge.exportKey('w1')).toEqual({ ok: false, failure: 'spent' });
    expect(prompts).toBe(0);
    const atExport = testProviderClient({
      post: async (path) => (path === 'challenge' ? { status: 200, body: { challenge: 'Y2g', allowCredentials: [] } } : spent),
      assert,
      ticketFor: async () => 'TEST-ticket',
    });
    expect(await atExport.exportKey('w1')).toEqual({ ok: false, failure: 'spent' });
    const other = testProviderClient({ post: async () => ({ status: 410, body: { error: 'gone' } }), assert });
    expect(await other.exportKey('w1')).toEqual({ ok: false, failure: 'refused' });
  });

  it('shared embedded status deduplicates in-flight reads, isolates aborts, and invalidates on create/backedUp', async () => {
    let calls = 0;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const gasSponsor = { set: false as const, code: GAS_SPONSOR_UNSET };
    let backedUpAt: string | undefined;
    const api = {
      call: async (record: { name: string }) => {
        if (record.name === 'protocol.embeddedWallet.status') {
          calls += 1;
          if (calls === 1) await gate;
          return { ok: true as const, data: { provider: TEST, wallet: null, gasSponsor, ...(backedUpAt ? { backedUpAt } : {}) } };
        }
        if (record.name === 'protocol.embeddedWallet.backedUp') {
          backedUpAt = '2026-12-24T00:00:00.000Z';
          return { ok: true as const, data: { backedUpAt } };
        }
        return { ok: true as const, data: {} };
      },
    } as Pick<ApiClient, 'call'>;
    const ac1 = new AbortController();
    const ac2 = new AbortController();
    const p1 = readSharedEmbeddedStatus(api, ac1.signal);
    const p2 = readSharedEmbeddedStatus(api, ac2.signal);
    ac1.abort();
    expect(await p1).toMatchObject({ ok: false, reason: 'aborted' });
    release();
    expect(await p2).toMatchObject({ ok: true, data: { provider: TEST, wallet: null } });
    expect(calls).toBe(1);
    expect(await readSharedEmbeddedStatus(api)).toMatchObject({ ok: true, data: { provider: TEST, wallet: null } });
    expect(calls).toBe(1);
    await createEmbeddedWalletApi(api).backedUp({ with: 'key' });
    expect(await readSharedEmbeddedStatus(api)).toMatchObject({ ok: true, data: { backedUpAt } });
    expect(calls).toBe(2);
  });
});

describe('a TEST wallet that asks no passkey', () => {
  const provider: ProtocolEmbeddedWalletProvider = { ...TEST, noPasskey: true };
  const wallet = { address: '0x1111111111111111111111111111111111111111', providerWalletId: 'w-1' };
  const answering = (calls: Array<{ action: string; body: unknown }>) => async (action: string, body: unknown) => {
    calls.push({ action, body });
    return action === 'challenge'
      ? { status: 200, body: { challenge: 'c', allowCredentials: [] } }
      : { status: 200, body: { address: wallet.address, signature: '0x1' } };
  };

  // Catches: a page that keeps a ticket, which then works for anything and for whoever finds it.
  it('asks for a ticket for each act and asks no passkey, but the key itself takes both', async () => {
    const calls: Array<{ action: string; body: unknown }> = [];
    const assert = vi.fn(async () => ({ ok: true as const, data: ASSERTION }));
    let given = 0;
    const ticketFor = vi.fn(async () => `TEST-ticket-${(given += 1)}`);
    const client = testProviderClient({ post: answering(calls), assert, noPasskey: true, ticketFor });
    expect(await client.signMessage('w-1', 'hello')).toMatchObject({ ok: true });
    expect(calls).toEqual([{ action: 'sign', body: { walletId: 'w-1', payload: { message: 'hello' }, ticket: 'TEST-ticket-1' } }]);
    const hash = createHash('sha256')
      .update(JSON.stringify(['sign', { message: 'hello' }]))
      .digest('base64url');
    expect(ticketFor).toHaveBeenLastCalledWith('sign', hash);
    await client.signMessage('w-1', 'hello');
    expect(calls.at(-1)!.body).toMatchObject({ ticket: 'TEST-ticket-2' });
    expect(assert).not.toHaveBeenCalled();
    await client.exportKey('w-1');
    expect(assert).toHaveBeenCalledTimes(1);
    expect(calls.at(-1)!.body).toMatchObject({ ticket: 'TEST-ticket-3', assertion: ASSERTION });
    expect(ticketFor).toHaveBeenLastCalledWith('export', createHash('sha256').update('["export",null]').digest('base64url'));
  });

  it('says that nothing was signed while the provider gave no ticket', async () => {
    const calls: Array<{ action: string; body: unknown }> = [];
    const client = testProviderClient({ post: answering(calls), noPasskey: true, ticketFor: async () => null });
    expect(await client.signMessage('w-1', 'hello')).toEqual({ ok: false, failure: 'down', nothingSent: true });
    expect(calls).toEqual([]);
    const withPasskey = testProviderClient({ post: answering(calls), assert: async () => ({ ok: true, data: ASSERTION }) });
    expect(await withPasskey.exportKey('w-1')).toEqual({ ok: false, failure: 'down', nothingSent: true });
    expect(calls.map((one) => one.action)).toEqual(['challenge']);
  });

  // Catches: a press that hangs when the part for test money can't be loaded, one that never comes back after that, and one called unsent by a page that knows nothing.
  it('is loaded when it is asked for, says so when it can’t be, and only our service says that nothing went', async () => {
    const tx = { chainId: 11155111, to: `0x${'11'.repeat(20)}`, data: '0x', value: '0x0', nonce: 0 };
    const wallet = { address: tx.to, providerWalletId: 'w-1', signerTicket: 'TEST-ticket' };
    vi.resetModules();
    vi.doMock('./test-provider-client', () => {
      throw new Error('offline');
    });
    const asked = vi.fn(async (_url: string, _init: { body: string }) => new Response('{}', { status: 502 }));
    vi.stubGlobal('fetch', asked);
    const read = vi.fn(async (method: string) => (method === 'eth_getTransactionCount' ? '0x0' : '0xde0b6b3a7640000'));
    const close = vi.fn(async () => ({ isOut: false }));
    const door = { maySign: vi.fn(), handedIn: async () => [], open: async () => [], close, handIn: vi.fn(), again: vi.fn() };
    try {
      const { embeddedWalletClient: fresh } = await import('./provider-client');
      const first = fresh({ ...TEST, noPasskey: true }, wallet, read, door, undefined)!;
      expect(await first.signMessage('w-1', 'hello')).toEqual({ ok: false, failure: 'down', nothingSent: true });
      expect(await first.sendTransaction('w-1', tx), 'it may be out from before').toEqual({ ok: false, failure: 'down' });
      expect(await first.sendTransaction('w-1', { ...tx, chainId: 1 }), 'there it never can be').toEqual({
        ok: false,
        failure: 'real_network',
        nothingSent: true,
      });
      expect(await first.read('eth_chainId', [], tx.chainId)).toBeUndefined();
      expect([asked.mock.calls, read.mock.calls]).toEqual([[], []]);

      vi.doUnmock('./test-provider-client');
      expect(await first.sendTransaction('w-1', tx), 'it was never signed').toMatchObject({ ok: false });
      expect(close).toHaveBeenCalledTimes(1);
      expect([door.maySign.mock.calls, door.handIn.mock.calls]).toEqual([[], []]);
      const alone = fresh({ ...TEST, noPasskey: true }, wallet)!;
      expect([alone.signsOnly, await alone.sendTransaction('w-1', tx)]).toEqual([true, { ok: false, failure: 'unsupported' }]);
    } finally {
      vi.unstubAllGlobals();
      vi.doUnmock('./test-provider-client');
      vi.resetModules();
    }
  });

  it('is made without a passkey, and only where the server says so', async () => {
    const made: unknown[] = [];
    const embedded = (answer: ProtocolEmbeddedWalletProvider): Pick<EmbeddedWalletApi, 'status' | 'create'> => ({
      status: async () => ({ ok: true, data: { provider: answer, wallet: null, gasSponsor: { set: false, code: GAS_SPONSOR_UNSET } } }),
      create: async (passkey) => {
        made.push(passkey);
        return { ok: false, reason: 'error', message: 'TEST: enough' };
      },
    });
    const createPasskey = vi.fn(async () => ({ ok: true as const, data: PASSKEY }));
    const make = () => walletMaker(() => testProviderClient({ create: createPasskey }));
    await make()(embedded(provider));
    expect(createPasskey).not.toHaveBeenCalled();
    await make()(embedded(TEST));
    expect(made).toEqual([undefined, PASSKEY]);
  });
});
