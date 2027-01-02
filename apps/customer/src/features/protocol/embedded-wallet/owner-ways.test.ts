// What this catches: a key, a code or a proof that somebody else could use, a passkey that is lost and still opens the wallet, and a lost answer after which
// nobody gets in any more.
import { createECDH, createPrivateKey, sign } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import * as viem from 'viem';
import * as accounts from 'viem/accounts';
import {
  IDENTITY_EMBEDDED_WALLET_KEPT,
  IDENTITY_EMBEDDED_WALLET_RECOVERY_CODE,
  IDENTITY_EMBEDDED_WALLET_RECOVERY_DONE,
  IDENTITY_EMBEDDED_WALLET_RECOVERY_PROVE,
} from '@intafaced/contracts/identity-embedded-wallet-procedures';
import { standInOwnerProvider, standInPasskey, type StandInPasskey } from '../../../../../../tooling/scripts/stand-in-owner-provider.mjs';
import { ourService, network } from './owner-transaction.testkit';
import type { ClientFailure } from './provider-client';

const MAIL = 'somebody@mail.test';
const ORGANIZATION = '0000-service';

function serviceKey() {
  const own = createECDH('prime256v1');
  const all = own.generateKeys();
  const key = createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      // One key in 256 begins with a zero, which Node leaves out. It is put back before the key is written in letters: behind them it is another key.
      d: Buffer.from(own.getPrivateKey('hex').padStart(64, '0'), 'hex').toString('base64url'),
      x: all.subarray(1, 33).toString('base64url'),
      y: all.subarray(33).toString('base64url'),
    },
    format: 'jwk',
  });
  const publicKey = own.getPublicKey('hex', 'compressed');
  const stamp = (body: string) =>
    Buffer.from(
      JSON.stringify({
        publicKey,
        scheme: 'SIGNATURE_SCHEME_TK_API_P256',
        signature: sign('sha256', Buffer.from(body), key).toString('hex'),
      }),
    ).toString('base64url');
  return { publicKey, stamp };
}

async function person() {
  vi.resetModules();
  const [{ ownerProviderClient }, { wayBackIn }, { walletOf }] = await Promise.all([
    import('./provider-client'),
    import('./owner-ways'),
    import('./leaving'),
  ]);
  const service = serviceKey();
  const provider = standInOwnerProvider({ viem, accounts, service: { publicKey: service.publicKey, organizationId: ORGANIZATION } });
  const first = standInPasskey();
  const privateKey = accounts.generatePrivateKey();
  const wallet = provider.join({ ...first, privateKey });
  const at = provider.personAt(wallet.providerWalletId)!;
  const ours = ourService(network(), wallet.address, Date.now);
  const faults = { may: null as ClientFailure | null, lose: 0, silent: false };
  /** What went out of this page, to whomever. */
  const out: string[] = [];
  const keys = new Map<string, StandInPasskey>([[first.credentialId, first]]);
  const offered: (readonly string[])[] = [];
  let next = standInPasskey({ synced: true });
  const create = async () => {
    keys.set(next.credentialId, next);
    return { ok: true as const, data: next.made() };
  };
  const send = async (url: string, { headers, body }: { headers: Record<string, string>; body: string }) => {
    out.push(body);
    const said = await provider.submit(
      url.split('/submit/')[1]!,
      headers['X-Stamp-WebAuthn'] ?? null,
      body,
      headers['X-Stamp-Attested'] ?? null,
    );
    if (faults.lose-- > 0) throw new Error('no answer');
    return new Response(JSON.stringify(said.body), { status: said.status });
  };
  const kept = () => ({
    organizationId: at.organizationId,
    ownerId: at.userId,
    passkeys: at.passkeys.map(({ id, credentialId }) => ({ id, credentialId })),
    mail: at.email ? 's***@mail.test' : null,
  });
  const client = ownerProviderClient({
    wallet: { ...wallet, credentialId: first.credentialId },
    machines: provider.signers,
    createWith: create,
    assert: async (challenge, allowed) => {
      offered.push(allowed);
      const one = allowed.length ? allowed.map((id) => keys.get(id)).find((x) => x !== undefined) : [...keys.values()].at(-1);
      return one ? one.assert(challenge) : { ok: false, failure: 'passkey', nothingSent: true };
    },
    door: { ...ours.door, maySign: async (what) => (what.what === 'key' ? faults.may : null), kept: async () => kept() },
    read: async () => null,
    wait: async () => undefined,
    fetch: send,
  });
  /** Our service, as far as the page sees it. The code never passes through it. */
  let otpId = '';
  const act = async (path: string, type: string, parameters: object) => {
    const body = JSON.stringify({ type, timestampMs: String(Date.now()), organizationId: ORGANIZATION, parameters });
    return provider.ask(`submit/${path}`, service.stamp(body), body) as Promise<{
      status: number;
      body: { activity: { result: Record<string, Record<string, string>> } };
    }>;
  };
  const call = async ({ name }: { name: string }, input: unknown) => {
    out.push(JSON.stringify(input ?? null));
    const ok = (data: unknown) => ({ ok: true, data });
    if (name === IDENTITY_EMBEDDED_WALLET_KEPT.name && faults.silent && at.passkeys.length > 1)
      return { ok: false, reason: 'error', message: '', code: 'identity.wallet_recovery_down' };
    if (name === IDENTITY_EMBEDDED_WALLET_KEPT.name) return ok({ wallet: kept(), offers: null });
    if (name === IDENTITY_EMBEDDED_WALLET_RECOVERY_CODE.name) {
      const how = { otpType: 'OTP_TYPE_EMAIL', contact: at.email, appName: 'TEST', alphanumeric: false, otpLength: 8 };
      const { result } = (await act('init_otp', 'ACTIVITY_TYPE_INIT_OTP_V3', how)).body.activity;
      otpId = result.initOtpResultV2!.otpId!;
      return ok({ target: result.initOtpResultV2!.otpEncryptionTargetBundle, sentTo: 's***@mail.test' });
    }
    if (name === IDENTITY_EMBEDDED_WALLET_RECOVERY_PROVE.name) {
      const { sealed } = input as { sealed: string };
      const said = await act('verify_otp', 'ACTIVITY_TYPE_VERIFY_OTP_V2', { otpId, encryptedOtpBundle: sealed });
      return said.status === 200
        ? ok({ proof: said.body.activity.result.verifyOtpResult!.verificationToken })
        : { ok: false, reason: 'error', message: '', code: 'identity.wallet_recovery_code' };
    }
    if (name === IDENTITY_EMBEDDED_WALLET_RECOVERY_DONE.name) return ok({ passkeys: at.passkeys.length });
    throw new Error(`nobody answers ${name}`);
  };
  const back = wayBackIn(
    { call: call as never },
    {
      create,
      send,
      machines: provider.signers,
      wait: async () => undefined,
    },
  );
  return {
    client,
    back,
    provider,
    wallet,
    id: wallet.providerWalletId,
    at,
    first,
    privateKey,
    faults,
    out,
    offered,
    keys,
    walletOf,
    takes: (one: StandInPasskey) => (next = one),
    next: () => next,
  };
}

it('takes the key out for this page alone, and asks for no passkey when our service says no', async () => {
  const p = await person();
  p.faults.may = 'sign_in_again';
  expect(await p.client.exportKey(p.id)).toEqual({ ok: false, failure: 'sign_in_again', nothingSent: true });
  expect(p.first.asked()).toBe(0);
  p.faults.may = null;
  // The answer gets lost twice. It is the same act each time.
  p.faults.lose = 2;
  expect(await p.client.exportKey(p.id)).toEqual({ ok: true, data: { privateKey: p.privateKey } });
  expect(p.first.asked()).toBe(1);
  expect(p.out.join()).not.toContain(p.privateKey.slice(2));
  // Somebody in between hands another key out in its place.
  p.provider.faults.spoil = () => ({
    status: 'ACTIVITY_STATUS_COMPLETED',
    result: {
      exportWalletAccountResult: { exportBundle: JSON.stringify({ enclaveQuorumPublic: '04aa', dataSignature: '30', data: '00' }) },
    },
  });
  expect(await p.client.exportKey(p.id)).toMatchObject({ ok: false, failure: 'refused' });
});

it('lets a second passkey in, and it opens the wallet by itself', async () => {
  const p = await person();
  const second = p.next();
  expect(await p.client.addRecoveryPasskey(p.id)).toEqual({
    ok: true,
    data: { passkeys: 2, added: { credentialId: second.credentialId, synced: true } },
  });
  p.keys.delete(p.first.credentialId);
  expect(await p.client.signMessage(p.id, 'TEST')).toMatchObject({ ok: false, failure: 'passkey' });
  expect(await p.client.signMessage(p.id, 'TEST')).toMatchObject({ ok: true, data: { address: p.wallet.address } });
  expect(p.offered.at(-1)).toEqual([]);
});

it('brings somebody without their passkey back with the mailed code, and the lost one opens nothing any more', async () => {
  const p = await person();
  const fresh = p.next();
  expect(await p.client.letMailIn!(p.id, MAIL)).toEqual({ ok: true, data: { on: true } });
  p.keys.delete(p.first.credentialId);
  expect(await p.back.open('12345678')).toEqual({ is: 'again' });
  expect(await p.back.sendCode()).toMatchObject({ ok: true });
  const { to, code } = p.provider.mailed.at(-1)!;
  expect(to).toBe(MAIL);
  const wrong = code === '00000000' ? '11111111' : '00000000';
  expect(await p.back.open(wrong)).toMatchObject({ is: 'no', failure: { code: 'identity.wallet_recovery_code' } });
  expect(await p.back.open(code)).toEqual({ is: 'in', passkey: { credentialId: fresh.credentialId, synced: true }, earlier: 'gone' });
  expect(p.out.join()).not.toContain(code);
  expect(await p.client.signMessage(p.id, 'TEST')).toMatchObject({ ok: true, data: { address: p.wallet.address } });
  expect(p.offered.at(-1)).toEqual([fresh.credentialId]);
  expect(p.at.passkeys.map((one) => one.credentialId)).toEqual([fresh.credentialId]);
  // What the code gave is used up.
  expect(await p.back.finish()).toEqual({ is: 'again' });
});

it('goes on with the same passkey when the answer about it got lost, and with nothing for somebody else', async () => {
  const p = await person();
  await p.client.letMailIn!(p.id, MAIL);
  await p.back.sendCode();
  p.faults.lose = 4;
  expect(await p.back.open(p.provider.mailed.at(-1)!.code)).toEqual({ is: 'passkey', failure: 'down' });
  expect(p.at.passkeys).toHaveLength(2);
  const { credentialId } = p.next();
  p.takes(standInPasskey());
  expect(await p.back.finish()).toMatchObject({ is: 'in', passkey: { credentialId }, earlier: 'gone' });

  await p.back.sendCode();
  p.takes(standInPasskey());
  p.provider.faults.before = ({ path }) => (path === 'create_authenticators' ? { status: 502, body: {} } : null);
  expect(await p.back.open(p.provider.mailed.at(-1)!.code)).toMatchObject({ is: 'passkey' });
  expect(p.back.stage()).toBe('proven');
  p.walletOf('somebody else');
  expect(p.back.stage()).toBe('nothing');
  expect(await p.back.finish()).toEqual({ is: 'again' });
});

it('lets no mail back in once its owner turned it off, and then no proof of before either', async () => {
  const p = await person();
  await p.client.letMailIn!(p.id, MAIL);
  await p.back.sendCode();
  const { code } = p.provider.mailed.at(-1)!;
  expect(await p.client.letMailIn!(p.id, null)).toEqual({ ok: true, data: { on: false } });
  expect(await p.back.open(code)).toEqual({ is: 'passkey', failure: 'other_passkey' });
  expect(p.at.passkeys.map((one) => one.credentialId)).toEqual([p.first.credentialId]);
});

// Catches: somebody who is told that their lost phone opens nothing any more, while nobody knows that.
it('says that an earlier passkey may still open it until its keeper took it away, and takes it away at the next press', async () => {
  for (const silent of [false, true]) {
    const p = await person();
    const fresh = p.next();
    await p.client.letMailIn!(p.id, MAIL);
    await p.back.sendCode();
    p.faults.silent = silent;
    p.provider.faults.before = ({ path }) => (path === 'delete_authenticators' ? { status: 502, body: {} } : null);
    const { credentialId } = fresh;
    expect(await p.back.open(p.provider.mailed.at(-1)!.code)).toMatchObject({
      is: 'in',
      passkey: { credentialId },
      earlier: 'may open it',
    });
    expect(p.at.passkeys).toHaveLength(2);
    p.faults.silent = false;
    p.provider.faults.before = () => null;
    expect(await p.back.finish()).toMatchObject({ is: 'in', passkey: { credentialId }, earlier: 'gone' });
    expect(p.at.passkeys.map((one) => one.credentialId)).toEqual([credentialId]);
    expect(await p.back.finish()).toEqual({ is: 'again' });
  }
});
