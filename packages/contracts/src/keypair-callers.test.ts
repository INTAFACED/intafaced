import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createBankApproverEligibilityClient } from './bank-approver-eligibility-client.js';
import { createIdentityWatchlistsClient } from './identity-watchlists-client.js';
import { identityOperationDecisionInputSchema } from './operation-identity-decisions.js';
import { createIdentityOperationDecisionClient } from './operation-identity-client.js';
import { SERVICE_SIGNATURE_HEADER } from './service-auth.js';
import { verifyServiceRequest } from './service-auth-http.js';
import { createServiceSigner, createServiceVerifier, type Keyring, type ServiceName } from './service-keys.js';

function keyFor(service: ServiceName) {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const x = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
  const keyring: Keyring = [{ kid: `${service}.a`, svc: service, use: 's2s', x }];
  const pkcs8 = privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url');
  const signer = createServiceSigner({ service, kid: `${service}.a`, privateKey: pkcs8, keyring });
  return {
    s2s: { signer, mode: 'keypair' as const },
    verifierAt: (self: ServiceName) => createServiceVerifier({ self, keyring, bootSecond: 0 }),
  };
}

function recorder(answer: unknown) {
  return vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ result: { data: answer } }), { status: 200 }));
}

function judgedAt(fetcher: ReturnType<typeof recorder>, verifier: ReturnType<ReturnType<typeof keyFor>['verifierAt']>) {
  const [target, init] = fetcher.mock.calls[0]!;
  const url = new URL(String(target));
  const headers = init?.headers as Record<string, string>;
  return {
    legacy: headers[SERVICE_SIGNATURE_HEADER],
    judged: verifyServiceRequest({ method: 'POST', url: url.pathname, headers, body: String(init?.body) }, { verifier, mode: 'keypair' }),
  };
}

const merchantId = randomUUID();
const admission = {
  mode: 'grant' as const,
  intent: {
    businessId: randomUUID(),
    payloadHash: `sha256:${'a'.repeat(64)}`,
    operation: { service: 'svc-pay' as const, kind: 'payment.capture' as const, userId: randomUUID(), merchantId },
    authority: { kind: 'merchant_policy' as const, merchantId },
  },
};

describe('a service client that only has its S2S key still reaches the door that refuses the shared secret', () => {
  // Catches: a client that signs only with the shared secret, so with S2S_AUTH_MODE=keypair identity refuses every
  // trade and payment admission (or the client gives up before calling for want of a shared secret).
  it('operation admission is signed by svc-pay for svc-identity', async () => {
    expect(identityOperationDecisionInputSchema.safeParse(admission).success).toBe(true);
    const key = keyFor('svc-pay');
    const fetcher = recorder(null);
    await createIdentityOperationDecisionClient({ owner: 'svc-pay', identityUrl: 'http://identity.test', s2s: key.s2s, fetcher }).decide(
      admission,
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(judgedAt(fetcher, key.verifierAt('svc-identity'))).toEqual({
      legacy: undefined,
      judged: { service: 'svc-pay', scheme: 'keypair', rejected: null },
    });
  });

  // Catches: svc-pay's approver check to svc-bank signing only with the shared secret, so with S2S_AUTH_MODE=keypair
  // every withdrawal approver and allowlist approver reads as unavailable.
  it('bank approver eligibility is signed by svc-pay for svc-bank', async () => {
    const key = keyFor('svc-pay');
    const fetcher = recorder({ state: 'eligible', role: 'owner' });
    const result = await createBankApproverEligibilityClient({ bankUrl: 'http://bank.test', s2s: key.s2s, fetcher }).check({
      accountId: randomUUID(),
      userId: randomUUID(),
    });
    expect(result).toEqual({ state: 'eligible', role: 'owner' });
    expect(judgedAt(fetcher, key.verifierAt('svc-bank'))).toEqual({
      legacy: undefined,
      judged: { service: 'svc-pay', scheme: 'keypair', rejected: null },
    });
  });

  // Catches: svc-notify's watchlist read giving up before it calls identity when no shared secret is set, which
  // production allows in keypair mode, so every watchlist alert reads as unavailable.
  it('watchlists are read by svc-notify from svc-identity with no shared secret set', async () => {
    const key = keyFor('svc-notify');
    const fetcher = recorder({ lists: [] });
    const result = await createIdentityWatchlistsClient({ identityUrl: 'http://identity.test', s2s: key.s2s, fetcher }).read({
      userId: randomUUID(),
    });
    expect(result).toEqual({ state: 'read', lists: [] });
    expect(judgedAt(fetcher, key.verifierAt('svc-identity'))).toEqual({
      legacy: undefined,
      judged: { service: 'svc-notify', scheme: 'keypair', rejected: null },
    });
  });
});
