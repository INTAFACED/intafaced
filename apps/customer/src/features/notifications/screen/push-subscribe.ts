/** Subscribes this browser for device alerts. Only `deviceAddress` in `push-device.ts` loads it, because nobody needs it before they ask for them. */
import {
  hasPush,
  isBraveBrowser,
  isIosNonStandalone,
  pushDeviceGuidance,
  type DeviceAddressResult,
  type PushHost,
  type PushRegistration,
} from './push-device';

const PUSH_WORKER = '/push-sw.js';

function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const base64 = (key + '='.repeat((4 - (key.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function sameKey(held: ArrayBuffer | null | undefined, wanted: Uint8Array<ArrayBuffer>): boolean {
  if (!held) return true;
  const bytes = new Uint8Array(held);
  return bytes.length === wanted.length && bytes.every((byte, at) => byte === wanted[at]);
}

async function activeRegistration(
  worker: NonNullable<PushHost['navigator']['serviceWorker']>,
  registration: PushRegistration,
): Promise<PushRegistration> {
  if (registration.active || !worker.ready) return registration;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      worker.ready,
      new Promise<PushRegistration>((resolve) => {
        timer = setTimeout(() => resolve(registration), 4_000);
      }),
    ]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function isPushServiceError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String(err.name) : '';
  const message = 'message' in err ? String(err.message) : '';
  return name === 'AbortError' || /push service error|registration failed/i.test(message);
}

export async function subscribeDevice(host: PushHost, publicKey: string): Promise<DeviceAddressResult> {
  if (isIosNonStandalone(host)) {
    return { ok: false, code: 'iphone_home_screen', words: pushDeviceGuidance('iphone') };
  }
  const worker = host.navigator.serviceWorker;
  if (!worker || !hasPush(host)) {
    return { ok: false, code: 'push_unsupported', words: pushDeviceGuidance('unsupported') };
  }
  try {
    const registered = await worker.register(PUSH_WORKER, { scope: '/' });
    const registration = await activeRegistration(worker, registered);
    const wanted = keyBytes(publicKey);
    let subscription = await registration.pushManager.getSubscription();
    if (subscription && !sameKey(subscription.options?.applicationServerKey, wanted)) {
      await subscription.unsubscribe?.();
      subscription = null;
    }
    if (!subscription) {
      try {
        subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
      } catch (firstErr) {
        // Cold browser profiles often fail the very first GCM subscribe while initializing; retry once in non-Brave browsers.
        if (!isPushServiceError(firstErr) || (await isBraveBrowser(host))) throw firstErr;
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: wanted });
      }
    }
    const { endpoint, keys } = subscription.toJSON();
    if (!endpoint) {
      return { ok: false, code: 'push_subscribe_failed', words: 'Could not turn on device alerts in this browser. Try again.' };
    }
    return { ok: true, address: JSON.stringify({ endpoint, keys: keys ?? {} }), endpoint };
  } catch (err) {
    if (isPushServiceError(err) && (await isBraveBrowser(host))) {
      return { ok: false, code: 'brave_push_off', words: pushDeviceGuidance('brave') };
    }
    return { ok: false, code: 'push_subscribe_failed', words: 'Could not turn on device alerts in this browser. Try again.' };
  }
}
