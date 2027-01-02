import { generateKeyPairSync } from 'node:crypto';
import { s2sFromEnv, type CallerKey, type S2sEnv } from './s2s-env.js';
import { createServiceVerifier, parseKeyring, SERVICE_NAMES, type ServiceName, type ServiceVerifier } from './service-keys.js';

/**
 * For tests: every service with a key of its own, made on the spot and known to every other one in the same process. So a test starts services the
 * way a server does, where one asks and the other one checks who it is.
 */
const keys = new Map(
  SERVICE_NAMES.map((svc) => {
    const { publicKey, privateKey } = generateKeyPairSync('ed25519');
    const x = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64url');
    return [svc, { x, key: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64url') }];
  }),
);
const KEYRING = JSON.stringify({ keys: [...keys].map(([svc, { x }]) => ({ kid: `${svc}.test`, svc, use: 's2s', x })) });

/** What such a service finds in its settings. */
export const testS2sEnv = (self: ServiceName): S2sEnv & Record<string, string> => ({
  S2S_AUTH_MODE: 'keypair',
  S2S_KEYRING: KEYRING,
  S2S_SIGNING_KID: `${self}.test`,
  S2S_SIGNING_KEY: keys.get(self)?.key ?? '',
});
export function testCallerKey(self: ServiceName): CallerKey {
  const { signer, s2sMode: mode } = s2sFromEnv(testS2sEnv(self), self);
  if (!signer || !mode) throw new Error(`no test key for ${self}`);
  return { signer, mode };
}
/** What `self` checks a caller with. It remembers what it has seen, so each server under test gets one of its own. */
export const testVerifier = (self: ServiceName): ServiceVerifier =>
  createServiceVerifier({ self, keyring: parseKeyring(KEYRING), bootSecond: 0 });
