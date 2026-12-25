import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

const ADDRESS_HEX = /^0x[0-9a-fA-F]{40}$/;

/** Lowercase 64-char hex Keccak-256 of UTF-8 text (matches `viem`'s `keccak256(stringToHex(text)).slice(2)`). */
export function keccak256Text(text: string): string {
  return bytesToHex(keccak_256(utf8ToBytes(text)));
}

/** EIP-55 checksum form of a `0x`-prefixed 20-byte hex address. */
export function checksumAddress(address: string): string {
  const lower = address.slice(2).toLowerCase();
  const hash = keccak_256(utf8ToBytes(lower));
  const out = lower.split('');
  for (let i = 0; i < 40; i += 2) {
    const byte = hash[i >> 1] ?? 0;
    const hi = out[i];
    const lo = out[i + 1];
    if (byte >> 4 >= 8 && hi) out[i] = hi.toUpperCase();
    if ((byte & 0x0f) >= 8 && lo) out[i + 1] = lo.toUpperCase();
  }
  return `0x${out.join('')}`;
}

/** Strict EIP-55 address check (matches `viem`'s `isAddress(address)`): all-lowercase passes; any uppercase letter requires the exact EIP-55 checksum. */
export function isAddress(address: string): boolean {
  if (!ADDRESS_HEX.test(address)) return false;
  if (address.toLowerCase() === address) return true;
  return checksumAddress(address) === address;
}
