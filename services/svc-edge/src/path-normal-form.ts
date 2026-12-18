export type NotNormal = 'escaped-unreserved' | 'escaped-control' | 'escaped-backslash' | 'double-encoded' | 'empty-segment';

const UNRESERVED = /^[A-Za-z0-9\-._~]$/;
const ESCAPE = /%([0-9A-Fa-f]{2})/g;
const HEX_PAIR = /^[0-9A-Fa-f]{2}/;

export function notNormalReason(pathname: string): NotNormal | null {
  if (pathname.includes('//')) return 'empty-segment';
  for (const match of pathname.matchAll(ESCAPE)) {
    const byte = Number.parseInt(match[1]!, 16);
    if (UNRESERVED.test(String.fromCharCode(byte))) return 'escaped-unreserved';
    if (byte < 0x20 || byte === 0x7f) return 'escaped-control';
    if (byte === 0x5c) return 'escaped-backslash';
    if (byte === 0x25 && HEX_PAIR.test(pathname.slice(match.index + 3))) return 'double-encoded';
  }
  return null;
}
