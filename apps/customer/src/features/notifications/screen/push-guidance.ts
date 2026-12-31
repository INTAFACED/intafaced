/** What to change where a browser can't receive alerts yet. Only what turns them on or tells of them needs it, so it stands apart from the start. */
import type { PushHost } from './push-device';

export type PushGuidanceKind = 'iphone' | 'brave' | 'denied' | 'unsupported';

/** True on iPhone / iPad Safari tabs where Web Push is unavailable until installed to the Home Screen. */
export function isIosNonStandalone(host: PushHost): boolean {
  const ua = host.navigator.userAgent ?? '';
  const platform = host.navigator.platform ?? '';
  const ios = /iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && (host.navigator.maxTouchPoints ?? 0) > 1);
  if (!ios) return false;
  const standalone = host.navigator.standalone === true || host.matchMedia?.('(display-mode: standalone)')?.matches === true;
  return !standalone;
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
