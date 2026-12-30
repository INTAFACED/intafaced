import { vi } from 'vitest';

/** One device with passkeys on it, as a browser shows it to a page. What it answers is worked out of a secret of its own, the way WebAuthn's PRF does. */
export function passkeyDevice({
  prf = true,
  answersWhileMaking = false,
  copied = false,
  host = 'app.intafaced.test',
}: { prf?: boolean; answersWhileMaking?: boolean; copied?: boolean; host?: string } = {}) {
  const made: { id: Uint8Array<ArrayBuffer>; secret: Uint8Array<ArrayBuffer>; host: string }[] = [];
  const asked: { rpId: string | undefined; verified: string | undefined; attachment?: string | undefined }[] = [];
  const answers: Uint8Array[] = [];
  const device = {
    host,
    says: true,
    /** It forgets what it was, as a broken keeper of passkeys would. */ changes: false,
    made,
    asked,
    answers,
  };

  class Assertion {
    constructor(readonly authenticatorData: ArrayBuffer) {}
  }
  class PasskeyCredential {
    constructor(
      readonly rawId: ArrayBuffer,
      readonly response: unknown,
      private readonly results: AuthenticationExtensionsClientOutputs,
    ) {}
    getClientExtensionResults = () => this.results;
  }
  const answer = async (secret: Uint8Array<ArrayBuffer>, input: BufferSource) => {
    const key = await crypto.subtle.importKey('raw', secret, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const said = await crypto.subtle.sign('HMAC', key, input);
    answers.push(new Uint8Array(said.slice(0)));
    return said;
  };
  const flags = () => {
    const data = new Uint8Array(37);
    data[32] = 0x05 | (copied ? 0x18 : 0);
    return data.buffer;
  };
  const stopped = () => {
    if (!device.says) throw new DOMException('not allowed', 'NotAllowedError');
  };
  const credentials = {
    async create({ publicKey: q }: CredentialCreationOptions) {
      stopped();
      asked.push({
        rpId: q?.rp.id,
        verified: q?.authenticatorSelection?.userVerification,
        attachment: q?.authenticatorSelection?.authenticatorAttachment,
      });
      const one = {
        id: crypto.getRandomValues(new Uint8Array(16)),
        secret: crypto.getRandomValues(new Uint8Array(32)),
        host: q?.rp.id ?? '',
      };
      made.push(one);
      const input = q?.extensions?.prf?.eval?.first;
      const first = prf && answersWhileMaking && input ? await answer(one.secret, input) : null;
      return new PasskeyCredential(one.id.buffer, {}, prf ? { prf: { enabled: true, ...(first && { results: { first } }) } } : {});
    },
    async get({ publicKey: q }: CredentialRequestOptions) {
      stopped();
      asked.push({ rpId: q?.rpId, verified: q?.userVerification });
      const wanted = q?.allowCredentials?.map((one) => new Uint8Array(one.id instanceof ArrayBuffer ? one.id : one.id.buffer).join()) ?? [];
      const one = made.findLast((m) => m.host === q?.rpId && (wanted.length === 0 || wanted.includes(m.id.join())));
      if (!one) throw new DOMException('no passkey here', 'NotAllowedError');
      if (device.changes) one.secret.reverse();
      const input = q?.extensions?.prf?.eval?.first;
      const first = prf && input ? await answer(one.secret, input) : null;
      return new PasskeyCredential(one.id.buffer, new Assertion(flags()), first ? { prf: { results: { first } } } : {});
    },
  };
  const use = () => {
    vi.stubGlobal('PublicKeyCredential', PasskeyCredential);
    vi.stubGlobal('AuthenticatorAssertionResponse', Assertion);
    vi.stubGlobal('navigator', { credentials, locks: { request: async (_: string, ...rest: unknown[]) => call(rest.at(-1)) } });
    vi.stubGlobal('isSecureContext', true);
    vi.stubGlobal('location', { hostname: device.host, origin: `https://${device.host}`, host: device.host });
  };
  return { ...device, device, use };
}
const call = (work: unknown): unknown => (typeof work === 'function' ? work({}) : undefined);
