export const P2P_RULE_CLASS = /^[a-z][a-z_]{0,31}$/;

export const P2P_FIELD_KEY = /^[a-z][a-z0-9_]{0,39}$/;

export async function p2pInstrumentDetailsDigest(details: Readonly<Record<string, string>> | undefined): Promise<string> {
  if (details === undefined) return '';
  const pairs = Object.keys(details)
    .sort()
    .map((key) => [key, details[key]]);
  const bytes = new TextEncoder().encode(JSON.stringify(pairs));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}
