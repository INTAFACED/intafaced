export type DevicePermission = 'unsupported' | 'default' | 'granted' | 'denied';

export type PushHost = {
  Notification?: { permission: string; requestPermission(): Promise<string> };
  PushManager?: unknown;
  navigator: { serviceWorker?: { register(url: string, options?: { scope?: string }): Promise<PushRegistration> } };
};
type PushRegistration = {
  pushManager: {
    getSubscription(): Promise<PushSubscriptionLike | null>;
    subscribe(options: { userVisibleOnly: true; applicationServerKey: Uint8Array }): Promise<PushSubscriptionLike>;
  };
};
type PushSubscriptionLike = {
  toJSON(): { endpoint?: string; keys?: Record<string, string> };
  options?: { applicationServerKey?: ArrayBuffer | null };
  unsubscribe?(): Promise<boolean>;
};

export const browserHost = (): PushHost => (typeof window === 'undefined' ? { navigator: {} } : (window as unknown as PushHost));

const PUSH_WORKER = '/push-sw.js';

const asPermission = (value: string): DevicePermission => (value === 'granted' || value === 'denied' ? value : 'default');

function hasPush(host: PushHost): boolean {
  return Boolean(host.Notification && host.PushManager && host.navigator.serviceWorker);
}

export function readPermission(host: PushHost): DevicePermission {
  return hasPush(host) && host.Notification ? asPermission(host.Notification.permission) : 'unsupported';
}

export async function askPermission(host: PushHost): Promise<DevicePermission> {
  const now = readPermission(host);
  if (now !== 'default' || !host.Notification) return now;
  return asPermission(await host.Notification.requestPermission());
}

function keyBytes(key: string): Uint8Array {
  const base64 = (key + '='.repeat((4 - (key.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
}

function sameKey(held: ArrayBuffer | null | undefined, wanted: Uint8Array): boolean {
  if (!held) return true;
  const bytes = new Uint8Array(held);
  return bytes.length === wanted.length && bytes.every((byte, at) => byte === wanted[at]);
}

export async function deviceAddress(host: PushHost, publicKey: string): Promise<string> {
  const worker = host.navigator.serviceWorker;
  if (!worker) throw new Error('push unsupported');
  const registration = await worker.register(PUSH_WORKER, { scope: '/' });
  const wanted = keyBytes(publicKey);
  let subscription = await registration.pushManager.getSubscription();
  if (subscription && !sameKey(subscription.options?.applicationServerKey, wanted)) {
    await subscription.unsubscribe?.();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint) throw new Error('push subscription has no endpoint');
  return JSON.stringify({ endpoint, keys: keys ?? {} });
}
