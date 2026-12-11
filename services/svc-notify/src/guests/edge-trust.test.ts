import { describe, expect, it } from 'vitest';
import {
  EDGE_PRINCIPAL_HEADER,
  EDGE_SIGNATURE_HEADER,
  encodeForwardedPrincipal,
  encodePrincipal,
  generateEdgePrincipalKeyPair,
  signPrincipalHeader,
  signPrincipalHeaderEd25519,
} from '@intafaced/contracts';
import { BOOT_EDGE_SECRET, bootNotify } from '../testing/boot.js';

type Principal = Parameters<typeof encodeForwardedPrincipal>[0];

const USER = '11111111-1111-4111-8111-111111111111';
const edge = generateEdgePrincipalKeyPair();
const LIMITS = { maxLifetimeSeconds: 120, clockSkewSeconds: 10 };

const principal = (): Principal =>
  ({
    sub: USER,
    userId: USER,
    sid: '55555555-5555-4555-8555-555555555555',
    scopes: ['notify:read'],
    tier: 'basic',
    mfa: false,
    expiresAt: new Date(Date.now() + 600_000),
  }) as Principal;

const request = (raw: string, signature: string) => ({
  headers: { [EDGE_PRINCIPAL_HEADER]: raw, [EDGE_SIGNATURE_HEADER]: signature, 'x-intafaced-region': 'DE' },
  body: '{}',
});

const edgeSigned = (privateKey = edge.privateKey, maxLifetimeSeconds = LIMITS.maxLifetimeSeconds) => {
  const raw = encodeForwardedPrincipal(principal(), maxLifetimeSeconds);
  return request(raw, signPrincipalHeaderEd25519(raw, privateKey, 'DE'));
};

describe('guest ingress: edge principal', () => {





  it('index.ts hands the edge trust settings to the guest ingress context', async () => {
    const principalSeenBy = async (vars: Record<string, string | undefined>) => {
      const booted = await bootNotify(vars);
      try {
        const context = booted.trpc.createContext({ req: edgeSigned(), res: {} }) as { principal: { userId: string } | null };
        return context.principal?.userId ?? null;
      } finally {
        await booted.close();
      }
    };
    expect(
      await principalSeenBy({
        EDGE_PRINCIPAL_PUBLIC_KEY: edge.publicKey,
        EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: String(LIMITS.maxLifetimeSeconds),
        EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: String(LIMITS.clockSkewSeconds),
      }),
    ).toBe(USER);
    expect(await principalSeenBy({ EDGE_PRINCIPAL_PUBLIC_KEY: undefined })).toBeNull();
  });

  it('index.ts verifies the shared-secret principal with its own EDGE_PRINCIPAL_SECRET', async () => {
    const booted = await bootNotify();
    try {
      const raw = encodePrincipal(principal());
      const seenWith = (secret: string) =>
        (
          booted.trpc.createContext({ req: request(raw, signPrincipalHeader(raw, secret, 'DE')), res: {} }) as {
            principal: { userId: string } | null;
          }
        ).principal?.userId ?? null;
      expect(seenWith(BOOT_EDGE_SECRET)).toBe(USER);
      expect(seenWith('another-edge-secret-that-is-not-the-boot-one')).toBeNull();
    } finally {
      await booted.close();
    }
  });
});
