/** Turning alerts on for this device: the question of the browser, the address and the code. It comes when somebody presses that, and not with the first page. */
import {
  asPermission,
  hasPush,
  isBraveBrowser,
  readPermission,
  type DevicePermission,
  type PushHost,
  type PushRegistration,
} from './push-device';
import { isIosNonStandalone, pushDeviceGuidance } from './push-guidance';

const PUSH_WORKER = '/push-sw.js';
const VERIFY_MESSAGE_TYPE = 'intafaced:push-verify';
const SIX_DIGIT_CODE_RE = /\b(\d{6})\b/;

export type DeviceAddressResult =
  | { readonly ok: true; readonly address: string; readonly endpoint: string }
  | {
      readonly ok: false;
      readonly code: 'iphone_home_screen' | 'brave_push_off' | 'push_unsupported' | 'push_subscribe_failed';
      readonly words: string;
    };

export async function askPermission(host: PushHost): Promise<DevicePermission> {
  const now = readPermission(host);
  if (now !== 'default' || !host.Notification) return now;
  return asPermission(await host.Notification.requestPermission());
}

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

export async function deviceAddress(host: PushHost, publicKey: string): Promise<DeviceAddressResult> {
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

/** Extracts the 6-digit verification code from a `notify.channel.verify` notification body. */
export function extractVerifyCode(body: unknown): string | null {
  if (typeof body !== 'string') return null;
  const hit = SIX_DIGIT_CODE_RE.exec(body);
  return hit?.[1] ?? null;
}

/** Listens for the verification push posted back by `push-sw.js` during one-click setup. */
export function waitForVerifyCode(
  host: PushHost,
  timeoutMs = 15_000,
  { autoStart = true }: { readonly autoStart?: boolean } = {},
): { readonly promise: Promise<string | null>; arm(ms?: number): void; cancel(): void } {
  const worker = host.navigator.serviceWorker;
  if (!worker?.addEventListener || !worker.removeEventListener) {
    return { promise: Promise.resolve(null), arm: () => {}, cancel: () => {} };
  }
  let settled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done: (code: string | null) => void = () => {};
  const finish = (code: string | null): void => {
    if (settled) return;
    settled = true;
    if (timer !== undefined) clearTimeout(timer);
    worker.removeEventListener?.('message', onMessage);
    done(code);
  };
  const arm = (ms = timeoutMs): void => {
    if (settled) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => finish(null), ms);
  };
  const onMessage = (event: { data?: unknown }): void => {
    const data = event.data as { type?: unknown; body?: unknown } | null | undefined;
    if (!data || data.type !== VERIFY_MESSAGE_TYPE) return;
    const code = extractVerifyCode(data.body);
    if (code) finish(code);
  };
  const promise = new Promise<string | null>((resolve) => {
    done = resolve;
    worker.addEventListener?.('message', onMessage);
    worker.startMessages?.();
    if (autoStart) arm(timeoutMs);
  });
  return { promise, arm, cancel: () => finish(null) };
}
