import { createECDH, createPrivateKey, createSign, type KeyObject } from 'node:crypto';
import { isRecord } from '@intafaced/contracts/guards';
import type { EmbeddedWalletPasskey } from '@intafaced/contracts/protocol-embedded-wallet';
import type { Address } from 'viem';
import { getAddress, isAddress } from 'viem/utils';

const TURNKEY_API_BASE_URL = 'https://api.turnkey.com';
const STAMP_SCHEME = 'SIGNATURE_SCHEME_TK_API_P256';
const CREATE_SUB_ORG = 'ACTIVITY_TYPE_CREATE_SUB_ORGANIZATION_V8';
const ETH_ACCOUNT = {
  curve: 'CURVE_SECP256K1',
  pathFormat: 'PATH_FORMAT_BIP32',
  path: "m/44'/60'/0'/0/0",
  addressFormat: 'ADDRESS_FORMAT_ETHEREUM',
} as const;
const TRANSPORTS: Record<string, string> = {
  ble: 'AUTHENTICATOR_TRANSPORT_BLE',
  internal: 'AUTHENTICATOR_TRANSPORT_INTERNAL',
  nfc: 'AUTHENTICATOR_TRANSPORT_NFC',
  usb: 'AUTHENTICATOR_TRANSPORT_USB',
  hybrid: 'AUTHENTICATOR_TRANSPORT_HYBRID',
  'smart-card': 'AUTHENTICATOR_TRANSPORT_SMART_CARD',
};
const PROVIDER_TIMEOUT_MS = 8000;

export interface ProviderWallet {
  readonly walletId: string;
  readonly address: Address;
  readonly ownerRef: string;
}

export class ProviderRefusedError extends Error {
  constructor(readonly status: number) {
    super(`wallet provider: refused (${status})`);
    this.name = 'ProviderRefusedError';
  }
}

export class ProviderUnavailableError extends Error {
  constructor(
    readonly detail: string,
    options?: ErrorOptions,
  ) {
    super(`wallet provider: ${detail}`, options);
    this.name = 'ProviderUnavailableError';
  }
}

export interface EmbeddedWalletMaker {
  createWallet(input: { ownerRef: string; passkey: EmbeddedWalletPasskey }): Promise<ProviderWallet>;
}
/** Somebody's wallet as its provider has it: who opens it there, and where a code for it would go. */
export interface WalletAtProvider {
  readonly organizationId: string;
  readonly ownerId: string;
  /** Null: its owner never said that a mail may let them back in. */
  readonly email: string | null;
  readonly passkeys: readonly { readonly id: string; readonly credentialId: string }[];
}
/**
 * The mailed code is the provider's. It is sent to the address its owner set with their passkey, and sealed on their own page for the provider alone, so we
 * never see it. What we do is say when one may be sent.
 */
export interface WalletCodes {
  walletOf(ownerRef: string): Promise<WalletAtProvider | null>;
  /** Nobody but us can have a code sent. While anybody could, a wait would protect nobody. */
  onlyWeSend(): Promise<boolean>;
  sendCode(email: string): Promise<{ readonly otpId: string; readonly target: string }>;
  /** `sealed`: the code and the page's own key, for the provider only. Null: it is wrong, old or used. Otherwise proof that this key belongs to that address. */
  proofOf(code: { readonly otpId: string; readonly sealed: string }): Promise<string | null>;
}

export interface TurnkeySettings {
  readonly organizationId: string | undefined;
  readonly apiPublicKey: string | undefined;
  readonly apiPrivateKey: string | undefined;
  readonly baseUrl?: string | undefined;
}

/** What stands for the provider on a local test stack: a program on the same machine, and nowhere else. Undefined: the real one. */
export function turnkeyTestUrl(raw: string | undefined, isTestStack: boolean): string | undefined {
  const value = raw?.trim() ?? '';
  if (!value) return undefined;
  const url = /^TEST:(http:\/\/(?:127\.0\.0\.1|localhost):\d{2,5})\/?$/.exec(value)?.[1];
  if (!url || !isTestStack)
    throw new Error('TURNKEY_TEST_URL is only for a local test stack, as TEST:http://127.0.0.1:<port>. Refusing to boot.');
  return url;
}

const turnkeySubOrgName = (ownerRef: string) => `intafaced:${ownerRef}`;

const b64url = (buf: Buffer) => buf.toString('base64url');

function turnkeyApiKey(settings: TurnkeySettings): { organizationId: string; publicKey: string; key: KeyObject } {
  const organizationId = settings.organizationId?.trim() ?? '';
  const publicKey = settings.apiPublicKey?.trim().toLowerCase() ?? '';
  const privateKey = settings.apiPrivateKey?.trim().toLowerCase() ?? '';
  const missing = [
    !organizationId && 'TURNKEY_ORGANIZATION_ID',
    !publicKey && 'TURNKEY_API_PUBLIC_KEY',
    !privateKey && 'TURNKEY_API_PRIVATE_KEY',
  ].filter(Boolean);
  if (missing.length) throw new Error(`The wallet provider needs ${missing.join(', ')}, which is blank. Refusing to boot.`);
  if (!/^[0-9a-f-]{1,64}$/.test(organizationId)) throw new Error('TURNKEY_ORGANIZATION_ID is not an organisation id. Refusing to boot.');
  if (!/^(02|03)[0-9a-f]{64}$/.test(publicKey))
    throw new Error('TURNKEY_API_PUBLIC_KEY is not a compressed P-256 public key in hex. Refusing to boot.');
  if (!/^[0-9a-f]{64}$/.test(privateKey)) throw new Error('TURNKEY_API_PRIVATE_KEY is not a P-256 private key in hex. Refusing to boot.');
  let uncompressed: Buffer;
  let compressed: string;
  try {
    const ecdh = createECDH('prime256v1');
    ecdh.setPrivateKey(Buffer.from(privateKey, 'hex'));
    uncompressed = ecdh.getPublicKey();
    compressed = ecdh.getPublicKey('hex', 'compressed');
  } catch (cause) {
    throw new Error('TURNKEY_API_PRIVATE_KEY is not a usable P-256 private key. Refusing to boot.', { cause });
  }
  if (compressed !== publicKey)
    throw new Error('TURNKEY_API_PUBLIC_KEY is not the public half of TURNKEY_API_PRIVATE_KEY. Refusing to boot.');
  const key = createPrivateKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      d: b64url(Buffer.from(privateKey, 'hex')),
      x: b64url(uncompressed.subarray(1, 33)),
      y: b64url(uncompressed.subarray(33, 65)),
    },
    format: 'jwk',
  });
  return { organizationId, publicKey, key };
}

function turnkeyStamp(body: string, publicKey: string, key: KeyObject): string {
  const signer = createSign('SHA256');
  signer.update(body);
  signer.end();
  const signature = signer.sign(key, 'hex');
  return b64url(Buffer.from(JSON.stringify({ publicKey, scheme: STAMP_SCHEME, signature })));
}

const providerId = (v: unknown): v is string => typeof v === 'string' && /^[A-Za-z0-9-]{1,64}$/.test(v);

export function turnkeyFromSettings(settings: TurnkeySettings, fetcher: typeof fetch = fetch): (EmbeddedWalletMaker & WalletCodes) | null {
  const blank = [settings.organizationId, settings.apiPublicKey, settings.apiPrivateKey].every((v) => !v?.trim());
  return blank ? null : turnkeyAdapter(settings, fetcher);
}

export function turnkeyAdapter(settings: TurnkeySettings, fetcher: typeof fetch = fetch): EmbeddedWalletMaker & WalletCodes {
  const { organizationId, publicKey, key } = turnkeyApiKey(settings);
  const base = settings.baseUrl ?? TURNKEY_API_BASE_URL;

  async function call(path: string, payload: unknown): Promise<unknown> {
    const body = JSON.stringify(payload);
    let res: Response;
    try {
      res = await fetcher(`${base}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Stamp': turnkeyStamp(body, publicKey, key) },
        body,
        signal: AbortSignal.timeout(PROVIDER_TIMEOUT_MS),
      });
    } catch (cause) {
      throw new ProviderUnavailableError('did not answer', { cause });
    }
    if (res.status >= 500 || res.status === 401 || res.status === 403) throw new ProviderUnavailableError(`answered ${res.status}`);
    if (res.status >= 400) throw new ProviderRefusedError(res.status);
    try {
      return await res.json();
    } catch (cause) {
      throw new ProviderUnavailableError('answered with something that is not JSON', { cause });
    }
  }

  async function addressOf(subOrgId: string, walletId: string): Promise<Address | null> {
    const answer = await call('/public/v1/query/list_wallet_accounts', { organizationId: subOrgId, walletId });
    const accounts = isRecord(answer) && Array.isArray(answer.accounts) ? answer.accounts : [];
    for (const account of accounts)
      if (
        isRecord(account) &&
        account.path === ETH_ACCOUNT.path &&
        typeof account.address === 'string' &&
        isAddress(account.address, { strict: false })
      )
        return getAddress(account.address);
    return null;
  }

  /** Its one part of the provider, which carries their id as its name. */
  async function partOf(ownerRef: string): Promise<string | null> {
    const found = await call('/public/v1/query/list_suborgs', {
      organizationId,
      filterType: 'NAME',
      filterValue: turnkeySubOrgName(ownerRef),
    });
    const ids = isRecord(found) && Array.isArray(found.organizationIds) ? found.organizationIds.filter(providerId) : [];
    if (ids.length > 1) throw new ProviderUnavailableError('holds more than one wallet for this person');
    return ids[0] ?? null;
  }

  /** What one activity came to. Null: the provider did it not. */
  async function act(path: string, type: string, parameters: Record<string, unknown>): Promise<Record<string, unknown> | null> {
    const answer = await call(`/public/v1/submit/${path}`, { type, timestampMs: String(Date.now()), organizationId, parameters });
    const activity = isRecord(answer) && isRecord(answer.activity) ? answer.activity : null;
    if (activity?.status === 'ACTIVITY_STATUS_FAILED' || activity?.status === 'ACTIVITY_STATUS_REJECTED') return null;
    if (activity?.status !== 'ACTIVITY_STATUS_COMPLETED' || !isRecord(activity.result))
      throw new ProviderUnavailableError(`did not finish ${path}`);
    return activity.result;
  }

  async function existing(ownerRef: string): Promise<ProviderWallet | null> {
    const subOrgId = await partOf(ownerRef);
    if (subOrgId === null) return null;
    const listed = await call('/public/v1/query/list_wallets', { organizationId: subOrgId });
    const wallets = isRecord(listed) && Array.isArray(listed.wallets) ? listed.wallets : [];
    const walletId = wallets.map((w) => (isRecord(w) ? w.walletId : null)).find(providerId);
    if (!walletId) throw new ProviderUnavailableError('holds this person but no wallet');
    const address = await addressOf(subOrgId, walletId);
    if (!address) throw new ProviderUnavailableError('holds a wallet with no Ethereum account');
    return { walletId: `${subOrgId}/${walletId}`, address, ownerRef };
  }

  return {
    async createWallet(input) {
      const registration = input.passkey.registration;
      // External: The provider binds a passkey only from its WebAuthn registration; a passkey without one cannot be bound.
      if (!registration) throw new ProviderRefusedError(400);
      const already = await existing(input.ownerRef);
      if (already) return already;
      const answer = await call('/public/v1/submit/create_sub_organization', {
        type: CREATE_SUB_ORG,
        timestampMs: String(Date.now()),
        organizationId,
        parameters: {
          subOrganizationName: turnkeySubOrgName(input.ownerRef),
          rootQuorumThreshold: 1,
          rootUsers: [
            {
              userName: 'wallet owner',
              apiKeys: [],
              oauthProviders: [],
              authenticators: [
                {
                  authenticatorName: 'passkey',
                  challenge: registration.challenge,
                  attestation: {
                    credentialId: input.passkey.credentialId,
                    clientDataJson: registration.clientDataJson,
                    attestationObject: registration.attestationObject,
                    transports: registration.transports.map((t) => TRANSPORTS[t]).filter(Boolean),
                  },
                },
              ],
            },
          ],
          wallet: { walletName: 'INTAFACED wallet', accounts: [ETH_ACCOUNT] },
        },
      });
      const activity = isRecord(answer) && isRecord(answer.activity) ? answer.activity : null;
      const status = activity?.status;
      if (status === 'ACTIVITY_STATUS_FAILED' || status === 'ACTIVITY_STATUS_REJECTED') throw new ProviderRefusedError(400);
      if (status !== 'ACTIVITY_STATUS_COMPLETED' || !isRecord(activity?.result))
        throw new ProviderUnavailableError('did not finish making the wallet');
      const result = Object.entries(activity.result).find(([k, v]) => k.startsWith('createSubOrganizationResult') && isRecord(v))?.[1];
      const subOrgId = isRecord(result) ? result.subOrganizationId : null;
      const wallet = isRecord(result) && isRecord(result.wallet) ? result.wallet : null;
      const walletId = wallet?.walletId;
      const address = Array.isArray(wallet?.addresses) ? wallet.addresses[0] : null;
      if (!providerId(subOrgId) || !providerId(walletId) || typeof address !== 'string' || !isAddress(address, { strict: false }))
        throw new ProviderUnavailableError('answered with no wallet');
      return { walletId: `${subOrgId}/${walletId}`, address: getAddress(address), ownerRef: input.ownerRef };
    },
    async walletOf(ownerRef) {
      const part = await partOf(ownerRef);
      if (part === null) return null;
      const answer = await call('/public/v1/query/list_users', { organizationId: part });
      const [owner, ...others] = isRecord(answer) && Array.isArray(answer.users) ? answer.users.filter(isRecord) : [];
      // We make each with one owner. With a second one nobody could say here who may be let in.
      if (!owner || others.length > 0 || !providerId(owner.userId)) throw new ProviderUnavailableError('doesn’t say who owns this wallet');
      const passkeys = Array.isArray(owner.authenticators) ? owner.authenticators.filter(isRecord) : [];
      return {
        organizationId: part,
        ownerId: owner.userId,
        email: typeof owner.userEmail === 'string' && owner.userEmail ? owner.userEmail : null,
        passkeys: passkeys.flatMap(({ authenticatorId, credentialId }) =>
          providerId(authenticatorId) && typeof credentialId === 'string' ? [{ id: authenticatorId, credentialId }] : [],
        ),
      };
    },
    async onlyWeSend() {
      const answer = await call('/public/v1/query/get_organization_configs', { organizationId });
      const configs = isRecord(answer) && isRecord(answer.configs) ? answer.configs : null;
      if (!configs) throw new ProviderUnavailableError('doesn’t say who may send a code');
      // External: its "auth proxy" sends a code to whoever asks, without our key.
      return !(Array.isArray(configs.features) ? configs.features : []).some(
        (one) => isRecord(one) && one.name === 'FEATURE_NAME_AUTH_PROXY',
      );
    },
    async sendCode(email) {
      const result = await act('init_otp', 'ACTIVITY_TYPE_INIT_OTP_V3', {
        otpType: 'OTP_TYPE_EMAIL',
        contact: email,
        appName: 'INTAFACED',
        alphanumeric: false,
        otpLength: 8,
        expirationSeconds: '600',
      });
      const sent = Object.entries(result ?? {}).find(([k, v]) => k.startsWith('initOtpResult') && isRecord(v))?.[1];
      if (!isRecord(sent) || !providerId(sent.otpId) || typeof sent.otpEncryptionTargetBundle !== 'string')
        throw new ProviderUnavailableError('sent no code');
      return { otpId: sent.otpId, target: sent.otpEncryptionTargetBundle };
    },
    async proofOf({ otpId, sealed }) {
      // A wrong code is a 400, or an activity that failed.
      const result = await act('verify_otp', 'ACTIVITY_TYPE_VERIFY_OTP_V2', {
        otpId,
        encryptedOtpBundle: sealed,
        expirationSeconds: '600',
      }).catch((err: unknown) => {
        if (err instanceof ProviderRefusedError && err.status !== 429) return null;
        throw err;
      });
      const proof = Object.entries(result ?? {}).find(([k, v]) => k.startsWith('verifyOtpResult') && isRecord(v))?.[1];
      return isRecord(proof) && typeof proof.verificationToken === 'string' ? proof.verificationToken : null;
    },
  };
}
