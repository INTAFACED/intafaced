/** `authData` as a CBOR text key, where the registration keeps what the device said of itself. */
const AUTH_DATA = [0x68, 0x61, 0x75, 0x74, 0x68, 0x44, 0x61, 0x74, 0x61] as const;
/** After the 32 bytes that name the site. */
const FLAGS_AT = 32;
const IS_SYNCED = 0x10;

/**
 * Whether whoever keeps this passkey (Apple, Google, a password manager) has a copy of it, by what the device said when it was made. Without one it is lost
 * with the device. Null: it can't be read. `attestationObject`: as the browser gives it, in base64url.
 */
export function passkeySynced(attestationObject: string | undefined): boolean | null {
  if (!attestationObject) return null;
  let bytes: Uint8Array;
  try {
    bytes = Uint8Array.from(atob(attestationObject.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  const key = bytes.findIndex((_, i) => AUTH_DATA.every((b, n) => bytes[i + n] === b));
  if (key < 0) return null;
  const at = key + AUTH_DATA.length;
  // A byte string: 0x58 with its length in one byte, 0x59 in two.
  const starts = bytes[at] === 0x58 ? at + 2 : bytes[at] === 0x59 ? at + 3 : null;
  const flags = starts === null ? undefined : bytes[starts + FLAGS_AT];
  return flags === undefined ? null : (flags & IS_SYNCED) !== 0;
}
