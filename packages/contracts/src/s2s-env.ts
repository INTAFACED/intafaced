import {
  createServiceSigner,
  createServiceVerifier,
  parseKeyring,
  ServiceKeyError,
  type ServiceName,
  type ServiceSigner,
  type ServiceVerifier,
} from './service-keys.js';
import type { ServiceAuthMode } from './service-auth-http.js';

export interface S2sFromEnv {
  serviceVerifier?: ServiceVerifier;
  s2sMode?: ServiceAuthMode;
  signer?: ServiceSigner;
}

export interface S2sEnv {
  S2S_AUTH_MODE?: string | undefined;
  S2S_KEYRING?: string | undefined;
  S2S_SIGNING_KID?: string | undefined;
  S2S_SIGNING_KEY?: string | undefined;
}

/** How a service signs what it asks of another one: with the key of its own, and with nothing else where that is all the other one takes. */
export interface CallerKey {
  readonly signer: ServiceSigner;
  readonly mode: ServiceAuthMode;
}
/** Undefined: no keys are handed out here. */
export function callerKey(env: S2sEnv, self: ServiceName): CallerKey | undefined {
  const { signer, s2sMode: mode } = s2sFromEnv(env, self);
  if (mode !== undefined && signer === undefined)
    throw new ServiceKeyError(`S2S_AUTH_MODE=${mode}: ${self} calls other services and has no key`);
  return signer && mode && { signer, mode };
}

export function s2sFromEnv(env: S2sEnv, self: ServiceName): S2sFromEnv {
  const mode = env.S2S_AUTH_MODE;
  if (mode === undefined || mode === 'off') return {};
  if (mode !== 'dual' && mode !== 'keypair') {
    throw new ServiceKeyError('S2S_AUTH_MODE must be exactly off, dual or keypair');
  }
  const keyringJson = env.S2S_KEYRING;
  if (keyringJson === undefined || keyringJson.trim() === '') {
    throw new ServiceKeyError(`S2S_AUTH_MODE=${mode} needs S2S_KEYRING`);
  }
  const keyring = parseKeyring(keyringJson);
  const { S2S_SIGNING_KID: kid, S2S_SIGNING_KEY: pkcs8 } = env;
  if ((kid === undefined) !== (pkcs8 === undefined)) {
    throw new ServiceKeyError('S2S_SIGNING_KID and S2S_SIGNING_KEY are set together or not at all');
  }
  return {
    serviceVerifier: createServiceVerifier({ self, keyring }),
    s2sMode: mode,
    ...(kid !== undefined && pkcs8 !== undefined
      ? { signer: createServiceSigner({ service: self, kid, privateKey: pkcs8, keyring }) }
      : {}),
  };
}
