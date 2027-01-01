/**
 * What goes between this page and the sealed machine where the provider keeps the wallets: nobody on the way can read it, and that includes the provider's own
 * front door and us. It is the standard for that (RFC 9180, P-256, HKDF-SHA256, AES-256-GCM), done by the browser itself.
 */

/** External: the key with which the provider's machine signs a wallet's key it gives out, and the one for where a mailed code goes (its library `crypto`). */
const GIVES_KEYS =
  '04cf288fe433cc4e1aa0ce1632feac4ea26bf2f5a09dcfe5a42c398e06898710330f0572882f4dbdf0f5304b8fc8703acd69adca9a4bbf7f5d00d20a5e364b2569';
const TAKES_CODES =
  '046b4f88421f76b6ba418afc2ea1d8ced671337d7db6b80478a60d8531bf8f17fa9a512f0fef96fc0c9b4cd9dff70b34992e520ce04c79d931f6ff6296b547d201';

const P256 = { name: 'ECDH', namedCurve: 'P-256' } as const;
const SIGNS = { name: 'ECDSA', namedCurve: 'P-256' } as const;
const SHA256 = { name: 'ECDSA', hash: 'SHA-256' } as const;
type Bytes = Uint8Array<ArrayBuffer>;
const utf8 = (text: string): Bytes => new TextEncoder().encode(text);
const NONE = new Uint8Array(0);
const join = (...parts: readonly Uint8Array[]): Bytes => {
  const all = new Uint8Array(parts.reduce((n, one) => n + one.length, 0));
  let at = 0;
  for (const one of parts) {
    all.set(one, at);
    at += one.length;
  }
  return all;
};
export const toHex = (bytes: Uint8Array): string => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
function fromHex(text: unknown): Bytes {
  if (typeof text !== 'string' || !/^(?:[0-9a-f]{2})+$/i.test(text)) throw new Error('not hex');
  return Uint8Array.from(text.match(/../g)!, (byte) => parseInt(byte, 16));
}

// ---------------------------------------------------------------- RFC 9180, base mode

const KEM = join(utf8('KEM'), new Uint8Array([0, 16]));
const SUITE = join(utf8('HPKE'), new Uint8Array([0, 16, 0, 1, 0, 2]));
const INFO = utf8('turnkey_hpke');

async function mac(key: Bytes, data: Bytes): Promise<Bytes> {
  // No key at all is the same as as many zeros, and some browsers take only the second.
  const its = await crypto.subtle.importKey('raw', key.length ? key : new Uint8Array(32), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return new Uint8Array(await crypto.subtle.sign('HMAC', its, data));
}
const extract = (salt: Bytes, suite: Bytes, label: string, from: Bytes) => mac(salt, join(utf8('HPKE-v1'), suite, utf8(label), from));
/** At most 32 bytes, which is one round. */
const expand = async (prk: Bytes, suite: Bytes, label: string, info: Bytes, length: number): Promise<Bytes> =>
  (await mac(prk, join(new Uint8Array([0, length]), utf8('HPKE-v1'), suite, utf8(label), info, new Uint8Array([1])))).slice(0, length);

/** `theirs`: the public key that isn't ours here, whole. `from`: the one made for this one message. */
async function box(ours: CryptoKey, theirs: Bytes, from: Bytes, to: Bytes) {
  const other = await crypto.subtle.importKey('raw', theirs, P256, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: other }, ours, 256));
  const secret = await expand(await extract(NONE, KEM, 'eae_prk', shared), KEM, 'shared_secret', join(from, to), 32);
  const context = join(new Uint8Array([0]), await extract(NONE, SUITE, 'psk_id_hash', NONE), await extract(NONE, SUITE, 'info_hash', INFO));
  const prk = await extract(secret, SUITE, 'secret', NONE);
  const key = await crypto.subtle.importKey('raw', await expand(prk, SUITE, 'key', context, 32), 'AES-GCM', false, ['encrypt', 'decrypt']);
  const how = { name: 'AES-GCM', iv: await expand(prk, SUITE, 'base_nonce', context, 12), additionalData: join(from, to) };
  return { key, how };
}

const whole = async (key: CryptoKey): Promise<Bytes> => new Uint8Array(await crypto.subtle.exportKey('raw', key));
const pairForOne = async (): Promise<CryptoKeyPair> => crypto.subtle.generateKey(P256, false, ['deriveBits']);

// ---------------------------------------------------------------- what the provider's machine signed

const pad = (n: Bytes): Bytes => {
  const bare = n.slice(Math.max(0, n.length - 32));
  return join(new Uint8Array(32 - bare.length), bare);
};
/** A signature as the provider writes it (DER), as the browser reads it: two numbers of 32 bytes. */
function plainSignature(der: Bytes): Bytes {
  const first = der[3] ?? 0;
  const r = der.slice(4, 4 + first);
  const second = der[5 + first] ?? 0;
  const s = der.slice(6 + first, 6 + first + second);
  if (der[0] !== 0x30 || der[2] !== 2 || der[4 + first] !== 2 || der.length !== 6 + first + second) throw new Error('not a signature');
  return join(pad(r), pad(s));
}
function derSignature(plain: Bytes): Bytes {
  const number = (half: Bytes): Bytes => {
    const from = half.findIndex((b) => b !== 0);
    const bare = half.slice(from < 0 ? 31 : from);
    const positive = (bare[0] ?? 0) & 0x80 ? join(new Uint8Array([0]), bare) : bare;
    return join(new Uint8Array([2, positive.length]), positive);
  };
  const both = join(number(plain.slice(0, 32)), number(plain.slice(32)));
  return join(new Uint8Array([0x30, both.length]), both);
}

/** What stands in a bundle, once it is sure that the provider's machine wrote it. Throws otherwise. */
async function signedBy(signer: string, bundle: unknown): Promise<Record<string, unknown>> {
  if (typeof bundle !== 'string') throw new Error('no bundle');
  const said = JSON.parse(bundle) as Record<string, unknown>;
  if (said.enclaveQuorumPublic !== signer) throw new Error('somebody else signed this');
  const data = fromHex(said.data);
  const key = await crypto.subtle.importKey('raw', fromHex(signer), SIGNS, false, ['verify']);
  if (!(await crypto.subtle.verify(SHA256, key, plainSignature(fromHex(said.dataSignature)), data))) throw new Error('not signed');
  return JSON.parse(new TextDecoder().decode(data)) as Record<string, unknown>;
}

// ---------------------------------------------------------------- the two things this is for

/** A wallet's key on its way out: only this page can open it, and only once. `to`: where the provider seals it for. */
export async function keyComesOut(
  signer: string = GIVES_KEYS,
): Promise<{ to: string; open(bundle: unknown, organizationId: string): Promise<Bytes> }> {
  const pair = await pairForOne();
  const mine = await whole(pair.publicKey);
  return {
    to: toHex(mine),
    async open(bundle, organizationId) {
      const said = await signedBy(signer, bundle);
      if (said.organizationId !== organizationId) throw new Error('of another wallet');
      const from = fromHex(said.encappedPublic);
      const { key, how } = await box(pair.privateKey, from, from, mine);
      return new Uint8Array(await crypto.subtle.decrypt(how, key, fromHex(said.ciphertext)));
    },
  };
}

/** A mailed code and the key that it should let in, for the provider's machine alone. */
export async function sealCode(target: string, code: string, publicKey: string, signer: string = TAKES_CODES): Promise<string> {
  const to = fromHex((await signedBy(signer, target)).targetPublic);
  const pair = await pairForOne();
  const from = await whole(pair.publicKey);
  const { key, how } = await box(pair.privateKey, to, from, to);
  const sealed = await crypto.subtle.encrypt(how, key, utf8(JSON.stringify({ otp_code: code, public_key: publicKey })));
  return JSON.stringify({ encappedPublic: toHex(from), ciphertext: toHex(new Uint8Array(sealed)) });
}

/** A key of this page that stands for the code's owner for a few minutes. It can't leave the browser. */
export async function pageKey(): Promise<{ publicKey: string; sign(body: string): Promise<string> }> {
  const pair = await crypto.subtle.generateKey(SIGNS, false, ['sign', 'verify']);
  const all = await whole(pair.publicKey);
  return {
    // The short way to write it: one half, and whether the other is even.
    publicKey: toHex(join(new Uint8Array([(all[64] ?? 0) & 1 ? 3 : 2]), all.slice(1, 33))),
    sign: async (body) => toHex(derSignature(new Uint8Array(await crypto.subtle.sign(SHA256, pair.privateKey, utf8(body))))),
  };
}
