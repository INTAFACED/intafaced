import { describe, expect, it, vi } from 'vitest';
import { hashMessage, hashTypedData, recoverMessageAddress, recoverTypedDataAddress, type TypedDataDefinition } from 'viem';
import { generatePrivateKey, privateKeyToAccount, sign } from 'viem/accounts';
import { CONFIRM_IN_BROWSER } from '../../../shared/passkeys-here';
import { embeddedProvider } from './embedded-provider';
import { walletOf } from './leaving';
import { payWords } from './owner-words';
import type { WalletDoor } from './owner-transaction';
import { joinSignature, OWNER_PROVIDER_API, stampChallenge } from './owner-signer';
import { ownerProviderClient, type WalletAssertion } from './provider-client';

const KEY = generatePrivateKey();
const ACCOUNT = privateKeyToAccount(KEY);
const WALLET = { address: ACCOUNT.address, providerWalletId: 'sub-org-1/wallet-1' };
/** Counts everything, as our service does while there is room. */
const DOOR: WalletDoor = {
  maySign: async () => null,
  handedIn: async () => [],
  open: async () => [],
  close: async () => ({ isOut: false }),
  handIn: async () => ({ is: 'unknown' }),
  again: async () => {},
};
const ASSERTION: WalletAssertion = { credentialId: 'Y3JlZA', clientDataJSON: 'e30', authenticatorData: 'AA', signature: 'AA' };
const TYPED: TypedDataDefinition = {
  domain: {
    name: 'HyperliquidSignTransaction',
    version: '1',
    chainId: 421614,
    verifyingContract: '0x0000000000000000000000000000000000000000',
  },
  types: {
    'HyperliquidTransaction:ApproveAgent': [
      { name: 'hyperliquidChain', type: 'string' },
      { name: 'agentAddress', type: 'address' },
      { name: 'agentName', type: 'string' },
      { name: 'nonce', type: 'uint64' },
    ],
  },
  primaryType: 'HyperliquidTransaction:ApproveAgent',
  message: { hyperliquidChain: 'Testnet', agentAddress: '0x1111111111111111111111111111111111111111', agentName: 'TEST', nonce: 1n },
};

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: string;
}

function provider(opts: { key?: `0x${string}`; status?: number; activityStatus?: string } = {}) {
  const sent: Sent[] = [];
  const fetch = async (url: string, init: { headers: Record<string, string>; body: string }) => {
    sent.push({ url, headers: init.headers, body: init.body });
    const payload = JSON.parse(init.body).parameters.payload as `0x${string}`;
    const sig = await sign({ hash: payload, privateKey: opts.key ?? KEY });
    const result = { r: sig.r.slice(2), s: sig.s.slice(2), v: sig.yParity === 1 ? '01' : '00' };
    const activity = { status: opts.activityStatus ?? 'ACTIVITY_STATUS_COMPLETED', result: { signRawPayloadResult: result } };
    return new Response(JSON.stringify({ activity }), { status: opts.status ?? 200 });
  };
  return { sent, fetch };
}

function passkey(answer: { ok: true; data: WalletAssertion } | { ok: false; failure: 'passkey' } = { ok: true, data: ASSERTION }) {
  const challenges: Array<[string, readonly string[]]> = [];
  const assert = async (challenge: string, allow: readonly string[]) => {
    challenges.push([challenge, allow]);
    return answer;
  };
  return { challenges, assert };
}

describe('the owner’s provider signs after the person’s passkey', () => {
  it('J-wallet-22 #8: the venue challenge is signed by the wallet, the passkey committing to the exact request', async () => {
    const p = provider();
    const k = passkey();
    const client = ownerProviderClient({ door: DOOR, wallet: WALLET, assert: k.assert, fetch: p.fetch });
    const signed = await client.signMessage(WALLET.providerWalletId, 'Sign in to the venue: TEST nonce 7');
    expect(signed.ok).toBe(true);
    if (!signed.ok) return;
    expect(signed.data.address).toBe(ACCOUNT.address);
    expect(
      await recoverMessageAddress({ message: 'Sign in to the venue: TEST nonce 7', signature: signed.data.signature as `0x${string}` }),
    ).toBe(ACCOUNT.address);
    expect(p.sent).toHaveLength(1);
    const [req] = p.sent;
    expect(req?.url).toBe(`${OWNER_PROVIDER_API}/public/v1/submit/sign_raw_payload`);
    const body = JSON.parse(req!.body);
    expect(body).toMatchObject({
      type: 'ACTIVITY_TYPE_SIGN_RAW_PAYLOAD_V2',
      organizationId: 'sub-org-1',
      parameters: {
        signWith: ACCOUNT.address,
        payload: hashMessage('Sign in to the venue: TEST nonce 7'),
        encoding: 'PAYLOAD_ENCODING_HEXADECIMAL',
        hashFunction: 'HASH_FUNCTION_NO_OP',
      },
    });
    expect(k.challenges).toEqual([[await stampChallenge(req!.body), []]]);
    expect(JSON.parse(req!.headers['X-Stamp-WebAuthn']!)).toEqual({
      authenticatorData: 'AA',
      clientDataJson: 'e30',
      credentialId: 'Y3JlZA',
      signature: 'AA',
    });
  });

  it('J-wallet-22 #8: the trading session’s approval (EIP-712) is signed by the wallet', async () => {
    const p = provider();
    const client = ownerProviderClient({ door: DOOR, wallet: WALLET, assert: passkey().assert, fetch: p.fetch });
    const signed = await client.signTypedData(WALLET.providerWalletId, TYPED);
    expect(signed.ok).toBe(true);
    if (!signed.ok) return;
    expect(await recoverTypedDataAddress({ ...TYPED, signature: signed.data.signature as `0x${string}` })).toBe(ACCOUNT.address);
    expect(JSON.parse(p.sent[0]!.body).parameters.payload).toBe(hashTypedData(TYPED));
  });

  // Catches: wallet orders offered to a wallet that turns every transaction away, and still not offered once it sends them.
  it('says that it only signs for exactly as long as it turns transactions away', async () => {
    const turnsAway = async (deps: Parameters<typeof ownerProviderClient>[0]) => {
      const client = ownerProviderClient(deps);
      const answer = await client.sendTransaction('x', { chainId: 84532, to: '0x', data: '0x', value: '0x0', nonce: 0 });
      expect(client.signsOnly === true).toBe(!answer.ok && answer.failure === 'unsupported');
      return client.signsOnly === true;
    };
    const read = async () => null;
    expect(await turnsAway({ wallet: null })).toBe(true);
    expect(await turnsAway({ wallet: WALLET, door: DOOR })).toBe(true);
    expect(await turnsAway({ wallet: WALLET, read })).toBe(true);
    expect(await turnsAway({ wallet: WALLET, door: DOOR, read })).toBe(false);
  });

  it('the challenge is the UTF-8 hex SHA-256 of the body, as the provider checks it', async () => {
    const expected = Buffer.from('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'utf8').toString('base64url');
    expect(await stampChallenge('abc')).toBe(expected);
  });

  it('joins r, s and v into one 65-byte signature, refusing a malformed answer', () => {
    expect(joinSignature({ r: '1', s: '2', v: '00' })).toBe(`0x${'1'.padStart(64, '0')}${'2'.padStart(64, '0')}1b`);
    expect(joinSignature({ r: 'a', s: 'b', v: '01' })?.endsWith('1c')).toBe(true);
    expect(joinSignature({ r: 'zz', s: '2', v: '00' })).toBeNull();
    expect(joinSignature({ r: '1', s: '2', v: '02' })).toBeNull();
    expect(joinSignature(null)).toBeNull();
  });

  it('planted faults keep their typed failures; nothing is sent without the passkey', async () => {
    const noPasskey = provider();
    expect(
      await ownerProviderClient({
        door: DOOR,
        wallet: WALLET,
        assert: passkey({ ok: false, failure: 'passkey' }).assert,
        fetch: noPasskey.fetch,
      }).signMessage(WALLET.providerWalletId, 'm'),
    ).toEqual({ ok: false, failure: 'passkey' });
    expect(noPasskey.sent).toHaveLength(0);

    // Our till app has no passkeys: nobody is asked for anything, and whoever refunds reads where they can.
    vi.stubGlobal('window', { intafacedTill: {} });
    const inApp = provider();
    const wallet = embeddedProvider({
      client: ownerProviderClient({ door: DOOR, wallet: WALLET, fetch: inApp.fetch }),
      walletId: WALLET.providerWalletId,
      address: WALLET.address,
      authorised: true,
    });
    await expect(wallet.request({ method: 'eth_signTypedData_v4', params: [WALLET.address, TYPED] })).rejects.toMatchObject({
      message: CONFIRM_IN_BROWSER,
    });
    vi.unstubAllGlobals();
    expect(inApp.sent).toHaveLength(0);

    const cases: Array<[Parameters<typeof provider>[0], string]> = [
      [{ status: 500 }, 'down'],
      [{ status: 401 }, 'other_passkey'],
      [{ status: 403 }, 'refused'],
      [{ status: 429 }, 'busy'],
      [{ activityStatus: 'ACTIVITY_STATUS_FAILED' }, 'refused'],
      [{ key: generatePrivateKey() }, 'refused'],
    ];
    for (const [opts, failure] of cases) {
      const client = ownerProviderClient({ door: DOOR, wallet: WALLET, assert: passkey().assert, fetch: provider(opts).fetch });
      expect(await client.signMessage(WALLET.providerWalletId, 'm'), JSON.stringify(opts)).toEqual({ ok: false, failure });
      expect(await client.signTypedData(WALLET.providerWalletId, TYPED), JSON.stringify(opts)).toEqual({ ok: false, failure });
    }

    expect(
      await ownerProviderClient({
        door: DOOR,
        wallet: WALLET,
        assert: passkey().assert,
        fetch: () => Promise.reject(new TypeError('Failed to fetch')),
      }).signMessage(WALLET.providerWalletId, 'm'),
    ).toEqual({
      ok: false,
      failure: 'down',
    });

    const k = passkey();
    expect(
      await ownerProviderClient({ door: DOOR, assert: k.assert, fetch: provider().fetch }).signMessage('sub-org-1/wallet-1', 'm'),
    ).toEqual({
      ok: false,
      failure: 'refused',
    });
    expect(
      await ownerProviderClient({ door: DOOR, wallet: WALLET, assert: k.assert, fetch: provider().fetch }).signMessage('other/wallet', 'm'),
    ).toEqual({
      ok: false,
      failure: 'refused',
    });
    expect(k.challenges).toHaveLength(0);
  });

  // Catches: a device with a passkey for signing in, one for the wallet and a main key that lets people guess, each time again.
  describe('of several passkeys on one device', () => {
    /** The keeper takes only the passkey that opens the wallet, and the person takes `takes` where the device lets them choose. */
    const device = (wallet: { address: string; providerWalletId: string; credentialId?: string }) => {
      const here = { takes: 'wallet', offered: [] as (readonly string[])[], says: true as boolean };
      const client = ownerProviderClient({
        door: DOOR,
        wallet,
        assert: async (_challenge, allow) => {
          here.offered.push(allow);
          return here.says ? { ok: true, data: { ...ASSERTION, credentialId: allow[0] ?? here.takes } } : { ok: false, failure: 'passkey' };
        },
        fetch: async (url, init) =>
          JSON.parse(init.headers['X-Stamp-WebAuthn']!).credentialId === 'wallet'
            ? provider().fetch(url, init)
            : new Response('{"code":3,"message":"could not verify WebAuthN signature"}', { status: 401 }),
      });
      return { here, sign: () => client.signMessage(wallet.providerWalletId, 'm') };
    };
    const of = (n: number, credentialId?: string) => ({
      address: ACCOUNT.address,
      providerWalletId: `sub-org-${n}/wallet`,
      ...(credentialId ? { credentialId } : {}),
    });

    it('offers only the one that our service noted, from the first time on', async () => {
      const { here, sign } = device(of(11, 'wallet'));
      expect(await sign()).toMatchObject({ ok: true });
      expect(here.offered).toEqual([['wallet']]);
    });

    it('says that another one was taken, lets them choose again, and from then on offers the one that opened it', async () => {
      const { here, sign } = device(of(12));
      here.takes = 'main key';
      expect(await sign()).toEqual({ ok: false, failure: 'other_passkey' });
      expect(payWords('other_passkey')).toContain('take the one called “wallet”');
      here.takes = 'wallet';
      expect(await sign()).toMatchObject({ ok: true });
      expect(await sign()).toMatchObject({ ok: true });
      expect(here.offered).toEqual([[], [], ['wallet']]);
    });

    it('lets them choose once the noted one isn’t there or was turned away, and never leaves them without a way in', async () => {
      const { here, sign } = device(of(13, 'gone'));
      expect(await sign()).toEqual({ ok: false, failure: 'other_passkey' });
      expect(await sign()).toMatchObject({ ok: true });
      here.says = false;
      expect(await sign()).toEqual({ ok: false, failure: 'passkey' });
      here.says = true;
      expect(await sign()).toMatchObject({ ok: true });
      expect(here.offered).toEqual([['gone'], [], ['wallet'], []]);
    });

    it('keeps nothing of it once they signed out', async () => {
      walletOf('sam');
      const { here, sign } = device(of(14));
      expect(await sign()).toMatchObject({ ok: true });
      walletOf(null);
      walletOf('sam');
      expect(await sign()).toMatchObject({ ok: true });
      expect(here.offered).toEqual([[], []]);
    });
  });

  // Catches: omitting nothingSent when lazy viem loading fails before the passkey prompt, which makes embeddedProvider falsely tell the person "whether it signed or sent is not known"
  it('reports nothingSent when loading viem fails before signing, with zero passkey prompts or provider requests', async () => {
    const p = provider();
    const k = passkey();
    const client = ownerProviderClient({
      door: DOOR,
      wallet: WALLET,
      assert: k.assert,
      fetch: p.fetch,
      loadViem: async () => {
        throw new Error('chunk load failed');
      },
    });

    expect(await client.signMessage(WALLET.providerWalletId, 'hello')).toEqual({
      ok: false,
      failure: 'down',
      nothingSent: true,
    });
    expect(await client.signTypedData(WALLET.providerWalletId, TYPED)).toEqual({
      ok: false,
      failure: 'down',
      nothingSent: true,
    });
    expect(k.challenges).toHaveLength(0);
    expect(p.sent).toHaveLength(0);

    const eip1193 = embeddedProvider({
      client,
      walletId: WALLET.providerWalletId,
      address: WALLET.address,
      authorised: true,
    });
    await expect(eip1193.request({ method: 'personal_sign', params: ['0x68656c6c6f', WALLET.address] })).rejects.toMatchObject({
      code: 4900,
      message: 'The wallet provider is not answering. Nothing was sent.',
    });
    await expect(
      eip1193.request({
        method: 'eth_signTypedData_v4',
        params: [WALLET.address, { ...TYPED, message: { ...TYPED.message, nonce: '1' } }],
      }),
    ).rejects.toMatchObject({
      code: 4900,
      message: 'The wallet provider is not answering. Nothing was sent.',
    });
    expect(k.challenges).toHaveLength(0);
    expect(p.sent).toHaveLength(0);
  });

  // Catches: caching a rejected viem import forever so signing can never recover after a transient load failure, or pre-warming viem when no Turnkey wallet exists
  it('clears a failed viem load so retry succeeds, caches after success, and warms only when a wallet is present', async () => {
    let coldLoads = 0;
    const coldLoad = async () => {
      coldLoads += 1;
      return import('./provider-client-viem');
    };
    ownerProviderClient({ loadViem: coldLoad });
    ownerProviderClient({ wallet: null, loadViem: coldLoad });
    expect(coldLoads).toBe(0);

    let shouldFail = true;
    let loads = 0;
    const loadViem = async () => {
      loads += 1;
      if (shouldFail) throw new Error('offline');
      return import('./provider-client-viem');
    };

    const p = provider();
    const k = passkey();
    const client = ownerProviderClient({ door: DOOR, wallet: WALLET, assert: k.assert, fetch: p.fetch, loadViem });
    // Pre-warming started once because deps.wallet is present
    expect(loads).toBe(1);

    expect(await client.signMessage(WALLET.providerWalletId, 'retry me')).toEqual({
      ok: false,
      failure: 'down',
      nothingSent: true,
    });
    expect(k.challenges).toHaveLength(0);
    expect(p.sent).toHaveLength(0);

    shouldFail = false;
    const signedMsg = await client.signMessage(WALLET.providerWalletId, 'retry me');
    expect(signedMsg.ok).toBe(true);
    if (!signedMsg.ok) return;
    expect(signedMsg.data.address).toBe(ACCOUNT.address);
    const loadsAfterSuccess = loads;

    const signedTyped = await client.signTypedData(WALLET.providerWalletId, TYPED);
    expect(signedTyped.ok).toBe(true);
    if (!signedTyped.ok) return;
    expect(signedTyped.data.address).toBe(ACCOUNT.address);
    expect(loads).toBe(loadsAfterSuccess);
    expect(k.challenges).toHaveLength(2);
    expect(p.sent).toHaveLength(2);
  });

  // Catches: a press that hangs or says nothing when the part that signs can't be loaded, or one that says a payment surely never left when nobody can say.
  it('says so when the part that signs can’t be loaded, and asks for no passkey', async () => {
    vi.resetModules();
    vi.doMock('./owner-signer', () => {
      throw new Error('offline');
    });
    try {
      const { ownerProviderClient: fresh } = await import('./provider-client');
      const p = provider();
      const k = passkey();
      const client = fresh({ door: DOOR, wallet: WALLET, assert: k.assert, fetch: p.fetch, read: async () => null });
      const unloaded = { ok: false, failure: 'down', nothingSent: true };
      expect(await client.signMessage(WALLET.providerWalletId, 'mine')).toEqual(unloaded);
      expect(await client.signTypedData(WALLET.providerWalletId, TYPED)).toEqual(unloaded);
      expect(
        await client.sendTransaction(WALLET.providerWalletId, { chainId: 84532, to: ACCOUNT.address, data: '0x', value: '0x0', nonce: 0 }),
      ).toEqual({
        ok: false,
        failure: 'down',
      });
      expect([k.challenges.length, p.sent.length]).toEqual([0, 0]);
    } finally {
      vi.doUnmock('./owner-signer');
      vi.resetModules();
    }
  });
});
