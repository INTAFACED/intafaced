import { z } from 'zod';
import { isBetaPosture, isExplicitDevOrTest } from '@intafaced/config';
import type {
  EmbeddedWalletPasskey,
  EmbeddedWalletProviderId,
  ProtocolEmbeddedWalletProvider,
  ProtocolEmbeddedWalletTicketInput,
} from '@intafaced/contracts/protocol-embedded-wallet';
import { getAddress, isAddress, type Address } from 'viem';
import { EDGE_PRINCIPAL_HEADER, EDGE_SIGNATURE_HEADER } from '@intafaced/contracts/edge';
import {
  IDENTITY_EMBEDDED_WALLET_PROVISION,
  IDENTITY_EMBEDDED_WALLET_ROUTE,
  type IdentityEmbeddedWalletRoute,
} from '@intafaced/contracts/identity-embedded-wallet-procedures';
import { trpcRecordReply, trpcRecordRequest } from '@intafaced/contracts/procedure-trpc';
import { s2sRequestHeaders, serviceCallSigner, type ServiceAuthMode } from '@intafaced/contracts/service-auth-http';
import type { ServiceSigner } from '@intafaced/contracts/service-keys';

export interface ProviderWallet {
  readonly walletId: string;
  readonly address: Address;
  readonly ownerRef: string;
}

export interface EmbeddedWalletProviderAdapter {
  readonly info: ProtocolEmbeddedWalletProvider;
  createWallet(input: {
    ownerRef: string;
    idempotencyKey: string;
    passkey?: EmbeddedWalletPasskey;
    forwarded?: Record<string, string>;
  }): Promise<ProviderWallet>;
  /** Only the TEST provider takes one. Null: it doesn't answer, or it gives none for this. */
  ticketFor?(wanted: TicketWanted): Promise<string | null>;
}
/** For one act of one wallet, asked for by somebody who is signed in. */
export interface TicketWanted extends ProtocolEmbeddedWalletTicketInput {
  readonly walletId: string;
  readonly ownerRef: string;
  readonly sessionId: string;
}

/** The stack's TEST provider where the beta leaves the passkey out. */
export type NoPasskeyProvider = EmbeddedWalletProviderAdapter;

export class ProviderRefusedError extends Error {
  constructor(
    readonly providerName: string,
    readonly status: number,
  ) {
    super(`${providerName}: refused (${status})`);
    this.name = 'ProviderRefusedError';
  }
}

export class ProviderUnavailableError extends Error {
  constructor(
    readonly providerName: string,
    readonly detail: string,
    options?: ErrorOptions,
  ) {
    super(`${providerName}: ${detail}`, options);
    this.name = 'ProviderUnavailableError';
  }
}

export interface EmbeddedWalletTestRoute {
  readonly adapter: EmbeddedWalletProviderAdapter;
  route(forwarded: Record<string, string> | undefined): Promise<IdentityEmbeddedWalletRoute>;
}

export type EmbeddedWalletSetting =
  | { readonly kind: 'unset' }
  | { readonly kind: 'unwired'; readonly id: EmbeddedWalletProviderId }
  | { readonly kind: 'ready'; readonly adapter: EmbeddedWalletProviderAdapter; readonly testRoute?: EmbeddedWalletTestRoute };

export const TEST_PROVIDER_DISPLAY_NAME = 'Passkey wallet provider';
const PROVIDER_TIMEOUT_MS = 8000;

export interface IdentityProvisionAuth {
  readonly internalSecret?: string | undefined;
  readonly s2sMode?: ServiceAuthMode | undefined;
  readonly signer?: ServiceSigner | undefined;
}

const MIN_INTERNAL_SECRET_LENGTH = 32;

type ProvisionHeaderSigner = (request: {
  method: string;
  url: URL;
  body: string;
  forwarded: Record<string, string>;
}) => Record<string, string>;

function requireIdentityProvisionSigner(auth: IdentityProvisionAuth | undefined): ProvisionHeaderSigner {
  if (auth?.s2sMode === 'keypair') {
    const signer = auth.signer;
    if (!signer)
      throw new Error(
        'PROTOCOL_EMBEDDED_WALLET_PROVIDER=turnkey with S2S_AUTH_MODE=keypair needs S2S_SIGNING_KID and S2S_SIGNING_KEY. Refusing to boot.',
      );
    return ({ method, url, body, forwarded }) =>
      s2sRequestHeaders(signer, {
        audience: 'svc-identity',
        method,
        url,
        body,
        context: {
          contentType: 'application/json',
          principal: forwarded[EDGE_PRINCIPAL_HEADER],
          principalSignature: forwarded[EDGE_SIGNATURE_HEADER],
          region: forwarded['x-intafaced-region'],
        },
      });
  }
  const secret = auth?.internalSecret?.trim() ?? '';
  const hasSecret = secret.length >= MIN_INTERNAL_SECRET_LENGTH;
  if (auth?.signer && !hasSecret) {
    const signer = auth.signer;
    return ({ method, url, body, forwarded }) =>
      s2sRequestHeaders(signer, {
        audience: 'svc-identity',
        method,
        url,
        body,
        context: {
          contentType: 'application/json',
          principal: forwarded[EDGE_PRINCIPAL_HEADER],
          principalSignature: forwarded[EDGE_SIGNATURE_HEADER],
          region: forwarded['x-intafaced-region'],
        },
      });
  }
  if (!hasSecret)
    throw new Error(
      `PROTOCOL_EMBEDDED_WALLET_PROVIDER=turnkey needs INTERNAL_SERVICE_SECRET (at least ${MIN_INTERNAL_SECRET_LENGTH} characters) or S2S_SIGNING_KEY to sign service-to-service calls to svc-identity. Refusing to boot.`,
    );
  const sign = serviceCallSigner({
    service: 'svc-protocol',
    audience: 'svc-identity',
    legacySecret: secret,
    s2s: auth?.signer ? { signer: auth.signer, mode: auth.s2sMode ?? 'dual' } : undefined,
  });
  return ({ method, url, body, forwarded }) =>
    sign(body, {
      method,
      url,
      contentType: 'application/json',
      forwarded: {
        raw: forwarded[EDGE_PRINCIPAL_HEADER] ?? '',
        signature: forwarded[EDGE_SIGNATURE_HEADER] ?? '',
        region: forwarded['x-intafaced-region'] ?? '',
      },
    });
}

export function embeddedWalletFromSetting(
  raw: string | undefined,
  testUrl: string | undefined,
  rawAppEnv: string | undefined,
  fetcher: typeof fetch = fetch,
  rawBetaPosture?: string,
  identityUrl?: string,
  auth?: IdentityProvisionAuth,
): EmbeddedWalletSetting {
  const value = raw?.trim() ?? '';
  if (!value) return { kind: 'unset' };
  const test = /^TEST:/i.exec(value);
  if (test) {
    if (!isExplicitDevOrTest(rawAppEnv) && !isBetaPosture(rawAppEnv, rawBetaPosture))
      throw new Error(
        `PROTOCOL_EMBEDDED_WALLET_PROVIDER is a TEST value but APP_ENV=${rawAppEnv ?? '(unset)'} is neither the local test stack nor the beta posture. Refusing to boot.`,
      );
    const id = value.slice(test[0].length).trim();
    if (id !== 'test' && id !== 'test-no-export')
      throw new Error(
        `PROTOCOL_EMBEDDED_WALLET_PROVIDER=TEST:${id} names no TEST provider; the only ones are TEST:test and TEST:test-no-export. Refusing to boot.`,
      );
    return { kind: 'ready', adapter: testProviderAdapter(requireLoopbackUrl(testUrl), fetcher, { export: id === 'test' }) };
  }
  if (value === 'turnkey') {
    const identity = requireIdentityUrl(identityUrl);
    const adapter = identityProvisionAdapter(identity, fetcher, auth);
    if (!testUrl?.trim()) return { kind: 'ready', adapter };
    if (!isExplicitDevOrTest(rawAppEnv) && !isBetaPosture(rawAppEnv, rawBetaPosture))
      throw new Error(
        `PROTOCOL_EMBEDDED_WALLET_TEST_URL beside turnkey keeps the TEST provider for walkers, but APP_ENV=${rawAppEnv ?? '(unset)'} is neither the local test stack nor the beta posture. Refusing to boot.`,
      );
    return {
      kind: 'ready',
      adapter,
      testRoute: { adapter: testProviderAdapter(requireLoopbackUrl(testUrl), fetcher), route: identityRouteClient(identity, fetcher) },
    };
  }
  if (value === 'privy') return { kind: 'unwired', id: value };
  if (value === 'test')
    throw new Error(
      'PROTOCOL_EMBEDDED_WALLET_PROVIDER=test must be written TEST:test, and only on the local test stack. Refusing to boot.',
    );
  throw new Error(`PROTOCOL_EMBEDDED_WALLET_PROVIDER="${value}" is not a provider this build knows (privy, turnkey). Refusing to boot.`);
}

function requireLoopbackUrl(raw: string | undefined): string {
  const value = raw?.trim() ?? '';
  let url: URL;
  try {
    url = new URL(value);
  } catch (cause) {
    throw new Error('PROTOCOL_EMBEDDED_WALLET_TEST_URL must be the TEST provider’s URL when the provider is TEST:test. Refusing to boot.', {
      cause,
    });
  }
  if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))
    throw new Error(
      'PROTOCOL_EMBEDDED_WALLET_TEST_URL must be a loopback http URL: the TEST provider is never reached over a network. Refusing to boot.',
    );
  return url.origin;
}

function requireIdentityUrl(raw: string | undefined): string {
  const value = raw?.trim() ?? '';
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
  } catch {}
  throw new Error(
    'PROTOCOL_EMBEDDED_WALLET_PROVIDER=turnkey needs IDENTITY_URL, svc-identity’s URL, which holds the provider’s key. Refusing to boot.',
  );
}

function identityRouteClient(identityUrl: string, fetcher: typeof fetch = fetch): EmbeddedWalletTestRoute['route'] {
  return async (forwarded) => {
    if (!forwarded || Object.keys(forwarded).length === 0)
      throw new ProviderUnavailableError(OWNER_PROVIDER_DISPLAY_NAME, 'was not asked: no signed-in person on this request');
    const sent = trpcRecordRequest(IDENTITY_EMBEDDED_WALLET_ROUTE, identityUrl, undefined);
    let res: Response;
    try {
      res = await fetcher(sent.url, {
        method: sent.method,
        headers: { 'content-type': 'application/json', ...forwarded },
        ...(sent.body === undefined ? {} : { body: sent.body }),
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });
    } catch (cause) {
      throw new ProviderUnavailableError(OWNER_PROVIDER_DISPLAY_NAME, 'could not be chosen: svc-identity did not answer', { cause });
    }
    let body: unknown = null;
    try {
      body = res.ok ? await res.json() : null;
    } catch {
      body = null;
    }
    const reply = body === null ? null : trpcRecordReply(IDENTITY_EMBEDDED_WALLET_ROUTE, body);
    if (!reply) throw new ProviderUnavailableError(OWNER_PROVIDER_DISPLAY_NAME, `could not be chosen: svc-identity answered ${res.status}`);
    return reply.at;
  };
}

const OWNER_PROVIDER_DISPLAY_NAME = 'your wallet provider';

export const OWNER_PROVIDER_INFO: ProtocolEmbeddedWalletProvider = Object.freeze({
  id: 'turnkey',
  displayName: 'Turnkey',
  test: false,
  capabilities: Object.freeze({ export: false, recovery: false }),
});

export function testProviderInfo(offers: { export: boolean } = { export: true }): ProtocolEmbeddedWalletProvider {
  return { id: 'test', displayName: TEST_PROVIDER_DISPLAY_NAME, test: true, capabilities: { export: offers.export, recovery: true } };
}

export function identityProvisionAdapter(
  identityUrl: string,
  fetcher: typeof fetch = fetch,
  auth?: IdentityProvisionAuth,
): EmbeddedWalletProviderAdapter {
  const sign = requireIdentityProvisionSigner(auth);
  const info = OWNER_PROVIDER_INFO;
  return {
    info,
    async createWallet(input) {
      if (!input.forwarded || Object.keys(input.forwarded).length === 0)
        throw new ProviderUnavailableError(info.displayName, 'was not asked: no signed-in person on this request');
      if (!input.passkey) throw new ProviderRefusedError(info.displayName, 400);
      const sent = trpcRecordRequest(IDENTITY_EMBEDDED_WALLET_PROVISION, identityUrl, { passkey: input.passkey });
      const bodyText = sent.body ?? '';
      const serviceHeaders = sign({ method: sent.method, url: new URL(sent.url), body: bodyText, forwarded: input.forwarded });
      let res: Response;
      try {
        res = await fetcher(sent.url, {
          method: sent.method,
          headers: { 'content-type': 'application/json', ...input.forwarded, ...serviceHeaders },
          body: sent.body,
          signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS + 2000),
        });
      } catch (cause) {
        throw new ProviderUnavailableError(info.displayName, 'did not answer', { cause });
      }
      if (res.status === 409) throw new ProviderRefusedError(info.displayName, res.status);
      if (!res.ok) throw new ProviderUnavailableError(info.displayName, `answered ${res.status}`);
      let body: unknown;
      try {
        body = await res.json();
      } catch (cause) {
        throw new ProviderUnavailableError(info.displayName, 'answered with something that is not JSON', { cause });
      }
      const reply = trpcRecordReply(IDENTITY_EMBEDDED_WALLET_PROVISION, body);
      const wallet = reply && readWallet(reply);
      if (!wallet) throw new ProviderUnavailableError(info.displayName, 'answered with no wallet');
      return wallet;
    },
  };
}

function readWallet(body: unknown): ProviderWallet | null {
  if (!body || typeof body !== 'object') return null;
  const { walletId, address, ownerRef } = body as Record<string, unknown>;
  if (typeof walletId !== 'string' || !/^[A-Za-z0-9_/-]{1,160}$/.test(walletId)) return null;
  if (typeof address !== 'string' || !isAddress(address, { strict: false })) return null;
  if (typeof ownerRef !== 'string' || !ownerRef) return null;
  return { walletId, address: getAddress(address), ownerRef };
}

type TestProviderCall = (path: string, init?: RequestInit) => Promise<{ status: number; body: unknown }>;

function testProviderCall(origin: string, info: ProtocolEmbeddedWalletProvider, fetcher: typeof fetch): TestProviderCall {
  return async (path, init) => {
    let res: Response;
    try {
      res = await fetcher(`${origin}${path}`, { ...init, signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS) });
    } catch (cause) {
      throw new ProviderUnavailableError(info.displayName, 'did not answer', { cause });
    }
    if (res.status >= 500) throw new ProviderUnavailableError(info.displayName, `answered ${res.status}`);
    let body: unknown = null;
    try {
      body = await res.json();
    } catch (cause) {
      throw new ProviderUnavailableError(info.displayName, 'answered with something that is not JSON', { cause });
    }
    return { status: res.status, body };
  };
}

const posted = (value: object): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(value),
});

const ticketSchema = z.object({ ticket: z.string().min(1) });

export function testProviderAdapter(
  origin: string,
  fetcher: typeof fetch = fetch,
  offers: { export: boolean } = { export: true },
): EmbeddedWalletProviderAdapter {
  const info = testProviderInfo(offers);
  const call = testProviderCall(origin, info, fetcher);
  return {
    info,
    async createWallet(input) {
      const { status, body } = await call('/server/wallets', posted(input));
      if (status >= 400) throw new ProviderRefusedError(info.displayName, status);
      const wallet = status === 200 ? readWallet(body) : null;
      if (!wallet) throw new ProviderUnavailableError(info.displayName, `answered ${status} with no wallet`);
      return wallet;
    },
    async ticketFor(wanted) {
      const answer = await call('/server/tickets', posted(wanted)).catch(() => null);
      const read = ticketSchema.safeParse(answer?.status === 200 ? answer.body : null);
      return read.success ? read.data.ticket : null;
    },
  };
}

export function noPasskeyProvider(rawUrl: string | undefined, fetcher: typeof fetch = fetch): NoPasskeyProvider {
  const adapter = testProviderAdapter(requireLoopbackUrl(rawUrl), fetcher);
  return { ...adapter, info: { ...adapter.info, noPasskey: true } };
}
