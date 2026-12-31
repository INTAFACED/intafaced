/**
 * The main key of a protected account. It is worked out of a passkey each time it is needed, on the person's own device, and kept nowhere: no storage,
 * no request and no log ever has it (`main-key.test.ts`). Losing the passkey is losing the key, and then only guardians can bring somebody back.
 *
 * Two things here are fixed for ever, because a protected account belongs to the address that comes out of them:
 *
 * - **The recipe** (`RECIPE`). Another word, another order or another length is another key. A better recipe gets a new version beside this one.
 * - **The web address.** A passkey answers only where it was made. It is bound to exactly the host this app stands on and not to the domain above it, so
 *   no other page of ours, and nobody who gets hold of one, can ask for it. Should the app ever move to another host, every main key made here is gone at once.
 */
const RECIPE = 'INTAFACED/protected-account/main-key/v1';
/** The order of secp256k1. A key is a number from 1 up to and without this one. */
const ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
/** 16 bytes more than a key has, so that folding them into its range favours no key that anybody could notice (FIPS 186-5, A.2.1). */
const DRAWN_BYTES = 48;
const TIMEOUT_MS = 120_000;
const NAME = 'INTAFACED main key';

const text = (words: string) => new TextEncoder().encode(words);
/** What the passkey is asked with. The browser puts its own words before it, so nothing else on this page can ask the same of it by accident. */
const question = () => text(`${RECIPE}/passkey`);

/** From what the passkey answers to the key itself. Never the answer as it is: it is stretched for this one purpose. */
export async function keyFrom(answer: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  if (answer.length !== 32) throw new Error('a passkey answers with 32 bytes');
  const secret = await crypto.subtle.importKey('raw', answer, 'HKDF', false, ['deriveBits']);
  const how = { name: 'HKDF', hash: 'SHA-256', salt: text(RECIPE), info: text('secp256k1') };
  const drawn = new Uint8Array(await crypto.subtle.deriveBits(how, secret, DRAWN_BYTES * 8));
  let number = 0n;
  for (const byte of drawn) number = (number << 8n) | BigInt(byte);
  drawn.fill(0);
  number = (number % (ORDER - 1n)) + 1n;
  const key = new Uint8Array(32);
  for (let i = 31; i >= 0; i--) {
    key[i] = Number(number & 0xffn);
    number >>= 8n;
  }
  return key;
}

/** What this device remembers of a main key: which passkey, and whose address comes out. Nothing in it is secret. */
export interface MainKeyHere {
  readonly credentialId: string;
  readonly address: string;
  /** Apple, Google or another keeper of passkeys can copy it to the person's other devices. Those hold the main key too, then. */
  readonly copied: boolean;
  readonly host: string;
  readonly made: number;
}
export type MainKeyFailure =
  /** This device or this browser can't do it. No weaker way takes its place. */
  | 'unsupported'
  | 'cancelled'
  /** They were free to choose, and took a passkey that never says anything of its own: the one of their wallet, or the one they sign in with. */
  | 'another passkey'
  /** Asked a second time, it gave another key. Nothing may ever be put behind it. */
  | 'not the same';
export type MainKeyResult<T> = { readonly ok: true; readonly data: T } | { readonly ok: false; readonly failure: MainKeyFailure };

const no = (failure: MainKeyFailure) => ({ ok: false, failure }) as const;
export const canHoldMainKey = (): boolean =>
  typeof window !== 'undefined' &&
  window.isSecureContext &&
  'PublicKeyCredential' in window &&
  'credentials' in navigator &&
  !!crypto.subtle;

const base64url = (bytes: ArrayBuffer): string =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
const bytesOf = (id: string): Uint8Array<ArrayBuffer> =>
  Uint8Array.from(atob(id.replace(/-/g, '+').replace(/_/g, '/')), (letter) => letter.charCodeAt(0));

/** The passkey's own answer, out of whatever else it says. Null: it has none, so it can't hold a main key. */
function answerOf(credential: PublicKeyCredential): Uint8Array<ArrayBuffer> | null {
  const first = credential.getClientExtensionResults().prf?.results?.first;
  if (!first) return null;
  const bytes = first instanceof ArrayBuffer ? new Uint8Array(first) : new Uint8Array(first.buffer, first.byteOffset, first.byteLength);
  return Uint8Array.from(bytes);
}
/** Bit 3 of the flags: this passkey may be copied (WebAuthn level 3, 6.1.3). */
const MAY_BE_COPIED = 0x08;
const isCopied = (authenticatorData: ArrayBuffer): boolean => ((new Uint8Array(authenticatorData)[32] ?? 0) & MAY_BE_COPIED) !== 0;

interface Asked {
  readonly credentialId: string;
  readonly copied: boolean;
  readonly answer: Uint8Array<ArrayBuffer>;
}
/** A face, a finger or the device's code, and what the passkey answers to that. `credentialId` null: the person picks which passkey. */
async function ask(credentialId: string | null): Promise<MainKeyResult<Asked>> {
  if (!canHoldMainKey()) return no('unsupported');
  let credential: Credential | null;
  try {
    credential = await navigator.credentials.get({
      publicKey: {
        rpId: location.hostname,
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        allowCredentials: credentialId === null ? [] : [{ type: 'public-key', id: bytesOf(credentialId) }],
        userVerification: 'required',
        timeout: TIMEOUT_MS,
        extensions: { prf: { eval: { first: question() } } },
      },
    });
  } catch {
    return no('cancelled');
  }
  if (!(credential instanceof PublicKeyCredential) || !(credential.response instanceof AuthenticatorAssertionResponse))
    return no('cancelled');
  const answer = answerOf(credential);
  if (!answer) return no(credentialId === null ? 'another passkey' : 'unsupported');
  return { ok: true, data: { credentialId: base64url(credential.rawId), copied: isCopied(credential.response.authenticatorData), answer } };
}

/** Works out the key, lends it to `work`, and wipes it. `work` must not keep it. */
async function lend<T>(answer: Uint8Array<ArrayBuffer>, work: (key: Uint8Array<ArrayBuffer>) => Promise<T>): Promise<T> {
  const key = await keyFrom(answer).finally(() => answer.fill(0));
  try {
    return await work(key);
  } finally {
    key.fill(0);
  }
}

type AddressOf = (key: Uint8Array<ArrayBuffer>) => Promise<string>;

/**
 * Makes a main key on this device. It is asked for once more before anybody hears of it, and only a key that comes back the same is one: an account
 * behind any other would be lost from its first minute.
 */
export async function makeMainKey(addressOf: AddressOf): Promise<MainKeyResult<MainKeyHere>> {
  if (!canHoldMainKey()) return no('unsupported');
  let made: Credential | null;
  try {
    made = await navigator.credentials.create({
      publicKey: {
        rp: { id: location.hostname, name: 'INTAFACED' },
        user: { id: crypto.getRandomValues(new Uint8Array(16)), name: NAME, displayName: NAME },
        challenge: crypto.getRandomValues(new Uint8Array(32)),
        pubKeyCredParams: [
          { type: 'public-key', alg: -7 },
          { type: 'public-key', alg: -257 },
        ],
        // On this very device. One that is made on another through a code would leave the key in the page here.
        authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'required', userVerification: 'required' },
        attestation: 'none',
        timeout: TIMEOUT_MS,
        extensions: { prf: { eval: { first: question() } } },
      },
    });
  } catch {
    return no('cancelled');
  }
  if (!(made instanceof PublicKeyCredential)) return no('cancelled');
  if (made.getClientExtensionResults().prf?.enabled !== true) return no('unsupported');
  const id = base64url(made.rawId);
  // Some browsers answer while they make it, and some only when they are asked again.
  const early = answerOf(made);
  const first = early ? { ok: true as const, data: { answer: early } } : await ask(id);
  if (!first.ok) return first;
  const address = await lend(first.data.answer, addressOf);
  const again = await ask(id);
  if (!again.ok) return again;
  if ((await lend(again.data.answer, addressOf)) !== address) return no('not the same');
  return { ok: true, data: { credentialId: id, address, copied: again.data.copied, host: location.hostname, made: Date.now() } };
}

/** Finds the main key that is on this device although this browser doesn't remember it, such as after Apple or Google brought it here. */
export async function findMainKey(addressOf: AddressOf): Promise<MainKeyResult<MainKeyHere>> {
  const found = await ask(null);
  if (!found.ok) return found;
  const { credentialId, copied, answer } = found.data;
  return { ok: true, data: { credentialId, copied, address: await lend(answer, addressOf), host: location.hostname, made: Date.now() } };
}

/** Has the main key sign once. It is worked out, checked against the address this device knows, used and dropped. */
export async function withMainKey<T>(
  here: MainKeyHere,
  addressOf: AddressOf,
  work: (key: Uint8Array<ArrayBuffer>) => Promise<T>,
): Promise<MainKeyResult<T>> {
  const asked = await ask(here.credentialId);
  if (!asked.ok) return asked;
  return lend(asked.data.answer, async (key) =>
    (await addressOf(key)) === here.address ? { ok: true, data: await work(key) } : no('not the same'),
  );
}
