// Signing in the browser, with the two small libraries viem itself uses. No key ever leaves this page.
import { secp256k1 } from '/lib/curves/secp256k1.js';
import { keccak_256 } from '/lib/hashes/sha3.js';

const text = new TextEncoder();
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const bytes = (h) => Uint8Array.from(h.replace(/^0x/, '').match(/../g) ?? [], (b) => parseInt(b, 16));
const join = (...parts) => Uint8Array.from(parts.flatMap((p) => [...p]));
const word = (n) => bytes(BigInt(n).toString(16).padStart(64, '0'));

export const newKey = () => `0x${hex(secp256k1.utils.randomPrivateKey())}`;
export const addressOf = (key) => `0x${hex(keccak_256(secp256k1.getPublicKey(bytes(key), false).slice(1)).slice(-20))}`;

function signDigest(key, digest) {
  const s = secp256k1.sign(digest, bytes(key), { lowS: true });
  return `0x${s.toCompactHex()}${(27 + s.recovery).toString(16)}`;
}

function field(type, value) {
  if (type === 'string') return keccak_256(text.encode(value));
  if (type === 'address') return word(value);
  if (type === 'uint64' || type === 'uint256') return word(value);
  if (type === 'bytes32') return bytes(value);
  throw new Error(`this page does not sign a ${type}`);
}

function structHash(name, fields, values) {
  const typeText = `${name}(${fields.map((f) => `${f.type} ${f.name}`).join(',')})`;
  return keccak_256(join(keccak_256(text.encode(typeText)), ...fields.map((f) => field(f.type, values[f.name]))));
}

export const DOMAIN = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' },
];

export function signTyped(key, typed) {
  const domain = structHash('EIP712Domain', DOMAIN, typed.domain);
  const message = structHash(typed.primaryType, typed.types[typed.primaryType], typed.message);
  return signDigest(key, keccak_256(join([0x19, 0x01], domain, message)));
}

export function signMessage(key, message) {
  const body = text.encode(message);
  return signDigest(key, keccak_256(join(text.encode(`\x19Ethereum Signed Message:\n${body.length}`), body)));
}

/** Just enough msgpack for an order: the venue hashes the action in this form. */
function pack(v) {
  const u = (n, size) => Array.from({ length: size }, (_, i) => Number((BigInt(n) >> BigInt(8 * (size - 1 - i))) & 0xffn));
  if (v === true) return [0xc3];
  if (v === false) return [0xc2];
  if (typeof v === 'number') {
    if (!Number.isSafeInteger(v) || v < 0) throw new Error('an order has whole numbers only');
    if (v < 0x80) return [v];
    if (v <= 0xff) return [0xcc, ...u(v, 1)];
    if (v <= 0xffff) return [0xcd, ...u(v, 2)];
    if (v <= 0xffffffff) return [0xce, ...u(v, 4)];
    return [0xcf, ...u(v, 8)];
  }
  if (typeof v === 'string') {
    const b = [...text.encode(v)];
    if (b.length > 255) throw new Error('an order has short texts only');
    return b.length < 32 ? [0xa0 | b.length, ...b] : [0xd9, b.length, ...b];
  }
  const items = Array.isArray(v) ? v : Object.entries(v).flat();
  const count = Array.isArray(v) ? v.length : items.length / 2;
  if (count > 15) throw new Error('an order has short lists only');
  return [(Array.isArray(v) ? 0x90 : 0x80) | count, ...items.flatMap(pack)];
}

/** What Hyperliquid will hash for this order. The page compares it with what it is asked to sign. */
export function orderDigest({ actionJson, nonce, expiresAfter }) {
  const u64 = (n) => word(n).slice(-8);
  return `0x${hex(keccak_256(join(pack(JSON.parse(actionJson)), u64(nonce), [0], [0], u64(expiresAfter))))}`;
}
