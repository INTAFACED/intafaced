/**
 * How the Post-quantum account room and the separate signing page talk (J-wallet-27): by address only. The signing page is
 * served on the app's own host with `sign.` in front, its passkeys belong to that host alone, and its
 * Content-Security-Policy lets it send nothing anywhere (security-headers-sign.conf). So no script in the app can use those
 * passkeys, and the only thing that leaves the page is what it puts in the address it goes back to: two public keys.
 */
export interface PqKeys {
  mainKey: string;
  backupKey: string;
}

export const POST_QUANTUM_PATH = '/uc/safe/post-quantum';
const SIGN = 'sign.';
/** One visit's own random word: a link from anywhere else does not carry the one this tab made. */
const VISIT = /^[0-9a-f]{32}$/;
const KEY = /^0x[0-9a-f]{64}$/;

/** The signing page's address for this visit, from the app's own page. */
export function signingLink(app: string, visit: string): string {
  const url = new URL(app);
  return `${url.protocol}//${SIGN}${url.host}/#${visit}`;
}

/** The visit the signing page was opened for; null when the address names none, or is not the signing host's. */
export function visitOf(signing: string): string | null {
  const { host, hash } = new URL(signing);
  const visit = hash.slice(1);
  return host.startsWith(SIGN) && VISIT.test(visit) ? visit : null;
}

/** Where the signing page goes back to with the two public keys: the app it belongs to, never an address it was given. */
export function returnLink(signing: string, visit: string, keys: PqKeys): string {
  const url = new URL(signing);
  return `${url.protocol}//${url.host.slice(SIGN.length)}${POST_QUANTUM_PATH}#${visit}.${keys.mainKey}.${keys.backupKey}`;
}

/** The keys the signing page came back with, only for the visit this tab started. */
export function keysBack(hash: string, visit: string | null): PqKeys | null {
  const [back, mainKey = '', backupKey = ''] = hash.replace(/^#/, '').split('.');
  return visit && back === visit && KEY.test(mainKey) && KEY.test(backupKey) ? { mainKey, backupKey } : null;
}
