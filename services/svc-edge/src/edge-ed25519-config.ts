import { createPrivateKey } from 'node:crypto';

export function edgeEd25519Config(source: {
  EDGE_PRINCIPAL_PRIVATE_KEY?: string | undefined;
  EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS?: number | undefined;
}): { privateKey: string; maxLifetimeSeconds: number } | undefined {
  const privateKey = source.EDGE_PRINCIPAL_PRIVATE_KEY;
  const maxLifetimeSeconds = source.EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS;
  if (privateKey === undefined && maxLifetimeSeconds === undefined) return undefined;
  if (privateKey === undefined || maxLifetimeSeconds === undefined) {
    throw new Error(
      'EDGE_PRINCIPAL_PRIVATE_KEY and EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS must be set together; there is no default lifetime.',
    );
  }
  assertEd25519PrivateKey(privateKey);
  return { privateKey, maxLifetimeSeconds };
}

function assertEd25519PrivateKey(privateKey: string): void {
  let type: string | undefined;
  try {
    type = createPrivateKey({ key: Buffer.from(privateKey, 'base64url'), format: 'der', type: 'pkcs8' }).asymmetricKeyType;
  } catch (cause) {
    throw new Error('EDGE_PRINCIPAL_PRIVATE_KEY must be a PKCS8 Ed25519 private key, base64url.', { cause });
  }
  if (type !== 'ed25519') throw new Error('EDGE_PRINCIPAL_PRIVATE_KEY must be an Ed25519 key.');
}
