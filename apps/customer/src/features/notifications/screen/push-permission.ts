/** Whether this browser may tell somebody something. Every page asks it at the start, and nothing else of what alerts on a device need. */
export type DevicePermission = 'unsupported' | 'default' | 'granted' | 'denied';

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

export const asPermission = (value: string): DevicePermission => (value === 'granted' || value === 'denied' ? value : 'default');

export function hasPush(host: PushHost): boolean {
  return Boolean(host.Notification && host.PushManager && host.navigator.serviceWorker);
}

export function readPermission(host: PushHost): DevicePermission {
  return hasPush(host) && host.Notification ? asPermission(host.Notification.permission) : 'unsupported';
}
