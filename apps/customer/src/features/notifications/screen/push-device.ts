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

export type PushRegistration = {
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

const PUSH_OWNER_STORAGE_KEY = 'intafaced:push-device-owner';

export const asPermission = (value: string): DevicePermission => (value === 'granted' || value === 'denied' ? value : 'default');

export function hasPush(host: PushHost): boolean {
  return Boolean(host.Notification && host.PushManager && host.navigator.serviceWorker);
}

export function readPermission(host: PushHost): DevicePermission {
  return hasPush(host) && host.Notification ? asPermission(host.Notification.permission) : 'unsupported';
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
