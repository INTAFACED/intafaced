import {
  EDGE_PRINCIPAL_HEADER,
  EDGE_SIGNATURE_HEADER,
  encodeForwardedPrincipal,
  generateEdgePrincipalKeyPair,
  signPrincipalHeaderEd25519,
} from '@intafaced/contracts/edge';
import { expect, it } from 'vitest';
import { person, signedInReader } from './signed-in.js';

const ANNA = '11111111-1111-4111-8111-111111111111';
const BEN = '22222222-2222-4222-8222-222222222222';
const door = generateEdgePrincipalKeyPair();
const read = signedInReader(
  { edgePublicKey: door.publicKey, principalLimits: { maxLifetimeSeconds: 60, clockSkewSeconds: 5 } },
  'svc-test',
);

type Said = Parameters<typeof encodeForwardedPrincipal>[0];
const says = (userId: string, more: Partial<Said> = {}, key = door.privateKey) => {
  const said: Said = {
    sub: userId,
    userId,
    sid: BEN,
    scopes: [],
    tier: 'none',
    mfa: true,
    expiresAt: new Date(Date.now() + 60_000),
    ...more,
  };
  const raw = encodeForwardedPrincipal(said, 60);
  return { [EDGE_PRINCIPAL_HEADER]: raw, [EDGE_SIGNATURE_HEADER]: signPrincipalHeaderEd25519(raw, key) };
};

// Catches: a service taking somebody for the person when the front door did not say so; to types and schemas every one of these is a header.
it('only what the front door has signed about a person names that person', () => {
  expect(read(says(ANNA))?.id).toBe(ANNA);
  expect(read(says(BEN))?.id).toBe(BEN);
  for (const headers of [
    {},
    says(ANNA, {}, generateEdgePrincipalKeyPair().privateKey),
    { ...says(ANNA), [EDGE_PRINCIPAL_HEADER]: says(BEN)[EDGE_PRINCIPAL_HEADER] },
    says(ANNA, { kid: BEN }),
    says(ANNA, { sub_account: BEN }),
  ]) {
    expect(read(headers), JSON.stringify(headers)).toBeNull();
    expect(() => person(read, 'try_me', headers)).toThrow('Please sign in first.');
  }
  expect(() => signedInReader({}, 'svc-test')).toThrow('EDGE_PRINCIPAL_PUBLIC_KEY');
});
