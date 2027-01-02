import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as viem from 'viem';
import * as accounts from 'viem/accounts';
import { standInHost, standInOwnerProvider, standInPasskey, standInService } from '../../../../tooling/scripts/stand-in-owner-provider.mjs';
import { turnkeyAdapter, turnkeyTestUrl } from './turnkey.js';

const ALICE = '11111111-1111-4111-8111-111111111111';
const service = standInService();
const provider = standInOwnerProvider({ viem, accounts, service });
let host: Awaited<ReturnType<typeof standInHost>>;
beforeAll(async () => {
  host = await standInHost(provider);
});
afterAll(() => host.close());
const ours = () =>
  turnkeyAdapter({
    organizationId: service.organizationId,
    apiPublicKey: service.publicKey,
    apiPrivateKey: service.privateKey,
    baseUrl: host.url,
  });

describe('a mailed code, as the provider of the wallets gives it', () => {
  it('a wallet has one owner and no address for a code until that owner sets one', async () => {
    const passkey = standInPasskey();
    const made = await ours().createWallet({ ownerRef: ALICE, passkey: passkey.made() });
    const it = await ours().walletOf(ALICE);
    expect(it).toMatchObject({ email: null, passkeys: [{ credentialId: passkey.credentialId }] });
    expect(made.walletId.startsWith(`${it?.organizationId}/`)).toBe(true);
    expect(await ours().walletOf('22222222-2222-4222-8222-222222222222')).toBeNull();
    provider.personAt(made.walletId)!.email = 'alice@example.test';
    expect((await ours().walletOf(ALICE))?.email).toBe('alice@example.test');
  });

  it('says it while anybody could have one sent without us', async () => {
    expect(await ours().onlyWeSend()).toBe(true);
    provider.faults.openDoor = true;
    expect(await ours().onlyWeSend()).toBe(false);
    provider.faults.openDoor = false;
  });

  it('a code goes to the address, and what isn’t sealed for the provider proves nothing', async () => {
    const sent = await ours().sendCode('alice@example.test');
    expect(provider.mailed.at(-1)).toMatchObject({ to: 'alice@example.test', code: expect.stringMatching(/^\d{8}$/) });
    expect(JSON.stringify(sent)).not.toContain(provider.mailed.at(-1)!.code);
    expect(await ours().proofOf({ otpId: sent.otpId, sealed: '{"encappedPublic":"04","ciphertext":"00"}' })).toBeNull();
  });

  it('the stand-in is for this machine alone, and for a test stack alone', () => {
    expect(turnkeyTestUrl('TEST:http://127.0.0.1:4999', true)).toBe('http://127.0.0.1:4999');
    for (const [raw, test] of [
      ['TEST:http://127.0.0.1:4999', false],
      ['http://127.0.0.1:4999', true],
      ['TEST:https://somewhere.example', true],
    ] as const)
      expect(() => turnkeyTestUrl(raw, test)).toThrow(/Refusing to boot/);
  });
});
