import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto';
import type { EmbeddedWalletPasskey } from '@intafaced/contracts/protocol-embedded-wallet';

const b64url = (buf: Buffer | Uint8Array) => Buffer.from(buf).toString('base64url');

function head(major: number, length: number): Buffer {
  if (length < 24) return Buffer.from([(major << 5) | length]);
  if (length < 0x100) return Buffer.from([(major << 5) | 24, length]);
  if (length < 0x10000) return Buffer.from([(major << 5) | 25, length >> 8, length & 0xff]);
  throw new Error('CBOR item too long for a passkey');
}
const cborBytes = (b: Buffer) => Buffer.concat([head(2, b.length), b]);
const cborText = (s: string) => Buffer.concat([head(3, Buffer.byteLength(s)), Buffer.from(s)]);
const cborInt = (n: number) => (n >= 0 ? head(0, n) : head(1, -1 - n));

function coseKeyOf(x: Buffer, y: Buffer): Buffer {
  return Buffer.concat([
    head(5, 5),
    cborInt(1),
    cborInt(2),
    cborInt(3),
    cborInt(-7),
    cborInt(-1),
    cborInt(1),
    cborInt(-2),
    cborBytes(x),
    cborInt(-3),
    cborBytes(y),
  ]);
}

function noneAttestationObject(authData: Buffer): Buffer {
  return Buffer.concat([
    head(5, 3),
    cborText('fmt'),
    cborText('none'),
    cborText('attStmt'),
    head(5, 0),
    cborText('authData'),
    cborBytes(authData),
  ]);
}

function registrationAuthData(rpId: string, credentialId: Buffer, coseKey: Buffer): Buffer {
  const rpIdHash = createHash('sha256').update(rpId).digest();
  const flags = Buffer.from([0x45]);
  const signCount = Buffer.alloc(4);
  const aaguid = Buffer.alloc(16);
  const idLength = Buffer.from([credentialId.length >> 8, credentialId.length & 0xff]);
  return Buffer.concat([rpIdHash, flags, signCount, aaguid, idLength, credentialId, coseKey]);
}

export function softwarePasskey(rpId: string, origin: string): EmbeddedWalletPasskey {
  const { publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  if (!jwk.x || !jwk.y) throw new Error('the TEST passkey has no public point');
  const x = Buffer.from(jwk.x, 'base64url');
  const y = Buffer.from(jwk.y, 'base64url');
  const credentialId = randomBytes(16);
  const challenge = randomBytes(32);
  const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge: b64url(challenge), origin, crossOrigin: false }));
  const authData = registrationAuthData(rpId, credentialId, coseKeyOf(x, y));
  return {
    credentialId: b64url(credentialId),
    publicKey: b64url(publicKey.export({ format: 'der', type: 'spki' })),
    algorithm: -7,
    registration: {
      challenge: b64url(challenge),
      clientDataJson: b64url(clientData),
      attestationObject: b64url(noneAttestationObject(authData)),
      transports: ['internal'],
    },
  };
}
