export type DevicePermission = 'unsupported' | 'default' | 'granted' | 'denied';

export type PushGuidanceKind = 'iphone' | 'brave' | 'denied' | 'unsupported';

export type PushHost = {
  Notification?: { permission: string; requestPermission(): Promise<string> };
  PushManager?: unknown;
  matchMedia?(query: string): { matches: boolean };
  navigator: {
    userAgent?: string;
    platform?: string;
    maxTouchPoints?: number;
    standalone?: boolean;
    brave?: { isBrave?(): Promise<boolean> };
    serviceWorker?: {
      register(url: string, options?: { scope?: string }): Promise<PushRegistration>;
      getRegistration?(scope?: string): Promise<PushRegistration | undefined>;
      ready?: Promise<PushRegistration>;
      startMessages?(): void;
      addEventListener?(type: 'message', listener: (event: { data?: unknown }) => void): void;
      removeEventListener?(type: 'message', listener: (event: { data?: unknown }) => void): void;
    };
  };
};

type PushRegistration = {
  active?: unknown;
  pushManager: {
    getSubscription(): Promise<PushSubscriptionLike | null>;
    subscribe(options: { userVisibleOnly: true; applicationServerKey: Uint8Array<ArrayBuffer> }): Promise<PushSubscriptionLike>;
  };
};

type PushSubscriptionLike = {
  endpoint?: string;
  toJSON(): { endpoint?: string; keys?: Record<string, string> };
  options?: { applicationServerKey?: ArrayBuffer | null };
  unsubscribe?(): Promise<boolean>;
};

export type DeviceAddressResult =
  | { readonly ok: true; readonly address: string; readonly endpoint: string }
  | {
      readonly ok: false;
      readonly code: 'iphone_home_screen' | 'brave_push_off' | 'push_unsupported' | 'push_subscribe_failed';
      readonly words: string;
    };

type BrowserNavigatorExtras = Navigator & {
  readonly standalone?: boolean;
  readonly brave?: { isBrave?(): Promise<boolean> };
};

export function browserHost(): PushHost {
  if (typeof window === 'undefined') return { navigator: {} };
  const nav = window.navigator as BrowserNavigatorExtras;
  return {
    ...(typeof window.Notification === 'function' ? { Notification: window.Notification } : {}),
    ...('PushManager' in window ? { PushManager: (window as Window & { PushManager?: unknown }).PushManager } : {}),
    ...(typeof window.matchMedia === 'function' ? { matchMedia: (query: string) => window.matchMedia(query) } : {}),
    navigator: {
      userAgent: nav.userAgent,
      platform: nav.platform,
      maxTouchPoints: nav.maxTouchPoints,
      ...(typeof nav.standalone === 'boolean' ? { standalone: nav.standalone } : {}),
      ...(nav.brave ? { brave: nav.brave } : {}),
      ...(nav.serviceWorker ? { serviceWorker: nav.serviceWorker } : {}),
    },
  };
}

const PUSH_WORKER = '/push-sw.js';
const PUSH_OWNER_STORAGE_KEY = 'intafaced:push-device-owner';
const VERIFY_MESSAGE_TYPE = 'intafaced:push-verify';
const SIX_DIGIT_CODE_RE = /\b(\d{6})\b/;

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

/** True on iPhone / iPad Safari tabs where Web Push is unavailable until installed to the Home Screen. */
export function isIosNonStandalone(host: PushHost): boolean {
  const ua = host.navigator.userAgent ?? '';
  const platform = host.navigator.platform ?? '';
  const ios = /iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && (host.navigator.maxTouchPoints ?? 0) > 1);
  if (!ios) return false;
  const standalone = host.navigator.standalone === true || host.matchMedia?.('(display-mode: standalone)')?.matches === true;
  return !standalone;
}

/** True when running inside Brave (which blocks Google FCM push until enabled in Settings -> Privacy and security). */
export async function isBraveBrowser(host: PushHost): Promise<boolean> {
  try {
    return (await host.navigator.brave?.isBrave?.()) === true;
  } catch {
    return false;
  }
}

/** Honest restart caveat observed in real Brave 159: GCM stays idle on restart until INTAFACED is opened once. */
export const BRAVE_RESTART_NOTE = 'After a Brave restart, open INTAFACED once so alerts listen again.';

/** One honest sentence telling the person what to change when their browser cannot receive device alerts yet. */
export function pushDeviceGuidance(kind: PushGuidanceKind): string {
  switch (kind) {
    case 'iphone':
      return 'On iPhone, tap Share, then Add to Home Screen, and open the app from there to allow alerts.';
    case 'brave':
      return `In Brave, turn on “Use Google services for push messaging” in Settings → Privacy and security, click Relaunch, then try again. ${BRAVE_RESTART_NOTE}`;
    case 'denied':
      return 'Alerts are blocked for this site in your browser settings. Allow notifications there, then try again.';
    case 'unsupported':
      return 'This browser doesn’t support device alerts.';
  }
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

/** Reads the current browser push subscription endpoint without registering a worker if none exists. */
export async function currentDeviceEndpoint(host: PushHost): Promise<string | null> {
  const worker = host.navigator.serviceWorker;
  if (!worker?.getRegistration) return null;
  try {
    const registration = await worker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return null;
    const endpoint = subscription.toJSON().endpoint ?? subscription.endpoint;
    return typeof endpoint === 'string' && endpoint.length > 0 ? endpoint : null;
  } catch {
    return null;
  }
}

/** Unsubscribes this browser's push subscription so a signed-out or switched device never receives prior-user pushes. */
export async function unsubscribeDevice(host: PushHost): Promise<boolean> {
  const worker = host.navigator.serviceWorker;
  if (!worker?.getRegistration) return false;
  try {
    const registration = await worker.getRegistration('/');
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription?.unsubscribe) return false;
    return await subscription.unsubscribe();
  } catch {
    return false;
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

export function readPushOwner(): string | null {
  try {
    const raw = localStorage.getItem(PUSH_OWNER_STORAGE_KEY);
    return raw && raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

export function writePushOwner(userId: string): void {
  try {
    localStorage.setItem(PUSH_OWNER_STORAGE_KEY, userId);
  } catch {}
}

export function clearPushOwner(): void {
  try {
    localStorage.removeItem(PUSH_OWNER_STORAGE_KEY);
  } catch {}
}
