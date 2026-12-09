import { createECDH } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { isRecord } from '@intafaced/contracts/guards';
import type { EmbeddedWalletPasskey } from '@intafaced/contracts/protocol-embedded-wallet';
import { createEmbeddedWalletRouter } from './router.js';
import { type EmbeddedWalletMaker } from './turnkey.js';

/** The owner's wallet provider. Every request is checked against the provider's published API shape. */
const ALICE = '11111111-1111-4111-8111-111111111111';
const SUB = '6b2c1c5e-0000-4000-8000-0000000000aa';
const WALLET = '6b2c1c5e-0000-4000-8000-0000000000bb';
const ADDRESS = '0x52908400098527886E0F7030069857D2E4169EE7';

// A throwaway P-256 key pair made here, never a real key.
const ecdh = createECDH('prime256v1');
ecdh.generateKeys();

const PASSKEY: EmbeddedWalletPasskey = {
  credentialId: 'Y3JlZC1h',
  publicKey: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE',
  algorithm: -7,
  registration: {
    challenge: 'Y2hhbGxlbmdl',
    clientDataJson: 'e30',
    attestationObject: 'o2NmbXRkbm9uZQ',
    transports: ['internal', 'hybrid'],
  },
};

/** `embeddedWallet.provision` called by `svc-protocol` with ALICE's forwarded principal. */
function provision(
  maker: EmbeddedWalletMaker | null,
  passkey = PASSKEY,
  options: {
    service?: string | null;
    principal?: { userId: string; scopes: string[]; kycTier: number; kind: string } | null;
    routeOf?: (userId: string) => Promise<'owner' | 'test'>;
  } = {},
) {
  const caller = createEmbeddedWalletRouter(maker, options.routeOf).createCaller({
    principal: 'principal' in options ? options.principal : { userId: ALICE, scopes: ['identity:write'], kycTier: 0, kind: 'user' },
    service: 'service' in options ? options.service : 'svc-protocol',
    region: 'XX',
    requestId: 'r',
  } as never);
  return caller.embeddedWallet.provision({ passkey });
}
/** The refusal code a failed provision carries (its cause's `code`). */
const refusalOf = async (work: Promise<unknown>) => {
  const err: unknown = await work.then(
    () => null,
    (e: unknown) => e,
  );
  const cause = (err as { cause?: unknown } | null)?.cause;
  return isRecord(cause) ? cause.code : err;
};

describe('the owner’s wallet provider: making the wallet', () => {
  it('refuses a direct person call, another service, or a call with no forwarded person before touching the provider (#12385)', async () => {
    let called = 0;
    const spy: EmbeddedWalletMaker = {
      createWallet: async () => {
        called += 1;
        return { walletId: `${SUB}/${WALLET}`, address: ADDRESS, ownerRef: ALICE };
      },
    };
    await expect(provision(spy, PASSKEY, { service: null })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    await expect(provision(spy, PASSKEY, { service: 'svc-trade' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(provision(spy, PASSKEY, { service: 'svc-protocol', principal: null })).rejects.toMatchObject({ code: 'UNAUTHORIZED' });
    expect(called).toBe(0);
  });

  it('checks routeOf is the owner route before calling the provider, refusing test-routed accounts (#12385)', async () => {
    let called = 0;
    const spy: EmbeddedWalletMaker = {
      createWallet: async () => {
        called += 1;
        return { walletId: `${SUB}/${WALLET}`, address: ADDRESS, ownerRef: ALICE };
      },
    };
    const asked: string[] = [];
    const work = provision(spy, PASSKEY, {
      routeOf: async (userId) => {
        asked.push(userId);
        return 'test';
      },
    });
    expect(await refusalOf(work)).toBe('wallet.embedded_route_not_owner');
    expect(asked).toEqual([ALICE]);
    expect(called).toBe(0);
  });
});
