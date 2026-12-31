import crypto from 'node:crypto';

/** The half of the front door's key that checks what it signed and can't sign anything itself. */
export function edgePrincipalPublicKeyFromPrivate(privateKey) {
  const priv = crypto.createPrivateKey({ key: Buffer.from(privateKey, 'base64url'), format: 'der', type: 'pkcs8' });
  if (priv.asymmetricKeyType !== 'ed25519') throw new Error('EDGE_PRINCIPAL_PRIVATE_KEY must be an Ed25519 key');
  return crypto.createPublicKey(priv).export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
}

/** What a service has to be told, so that it believes the front door and nobody else. */
export const edgeTrust = (privateKey) => ({
  EDGE_PRINCIPAL_PUBLIC_KEY: edgePrincipalPublicKeyFromPrivate(privateKey),
  EDGE_PRINCIPAL_MAX_LIFETIME_SECONDS: '30',
  EDGE_PRINCIPAL_CLOCK_SKEW_SECONDS: '5',
});
