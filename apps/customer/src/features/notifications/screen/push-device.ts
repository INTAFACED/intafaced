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

const asPermission = (value: string): DevicePermission => (value === 'granted' || value === 'denied' ? value : 'default');

function hasPush(host: PushHost): boolean {
  return Boolean(host.Notification && host.PushManager && host.navigator.serviceWorker);
}

export function readPermission(host: PushHost): DevicePermission {
  return hasPush(host) && host.Notification ? asPermission(host.Notification.permission) : 'unsupported';
}
