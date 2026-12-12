export interface PqKeys {
  mainKey: string;
  backupKey: string;
}

export const POST_QUANTUM_PATH = '/uc/safe/post-quantum';
const SIGN = 'sign.';
const VISIT = /^[0-9a-f]{32}$/;
const KEY = /^0x[0-9a-f]{64}$/;

export function signingLink(app: string, visit: string): string {
  const url = new URL(app);
  return `${url.protocol}//${signingHost(app)}/#${visit}`;
}

/** The signing page's host, named on the off page; read as text, so an app served from an IP address still opens. */
export function signingHost(app: string): string {
  return `${SIGN}${new URL(app).host}`;
}

export function visitOf(signing: string): string | null {
  const { host, hash } = new URL(signing);
  const visit = hash.slice(1);
  return host.startsWith(SIGN) && VISIT.test(visit) ? visit : null;
}

export function returnLink(signing: string, visit: string, keys: PqKeys): string {
  const url = new URL(signing);
  return `${url.protocol}//${url.host.slice(SIGN.length)}${POST_QUANTUM_PATH}#${visit}.${keys.mainKey}.${keys.backupKey}`;
}

export function appLink(signing: string): string {
  const url = new URL(signing);
  const host = url.host.startsWith(SIGN) ? url.host.slice(SIGN.length) : url.host;
  return `${url.protocol}//${host}${POST_QUANTUM_PATH}`;
}

export function keysBack(hash: string, visit: string | null): PqKeys | null {
  const [back, mainKey = '', backupKey = ''] = hash.replace(/^#/, '').split('.');
  return visit && back === visit && KEY.test(mainKey) && KEY.test(backupKey) ? { mainKey, backupKey } : null;
}
