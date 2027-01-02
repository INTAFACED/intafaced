/** What stands between this phone or computer and a message with the app closed, and what to do about it, for the browser and the system it runs on. */
import { browserHost, readPermission, type PushHost } from '../../../features/notifications/screen/push-device.ts';
import { isIosNonStandalone } from '../../../features/notifications/screen/push-guidance.ts';
import type { Moment } from '../../base/tell-here.ts';
import type { Visit } from '../../base/house.ts';
import type { Telling } from '../../plug/person.ts';

/**
 * `quiet`: messages come here, and this kind of them was switched off. `cant`: our service can't send any.
 * `iphone`: only from its home screen. `never`: this browser has no messages at all.
 */
export type Can = 'unread' | 'cant' | 'here' | 'quiet' | 'iphone' | 'blocked' | 'never' | 'ask';
/** Under which switch it is kept, so that nobody turns one kind on and hears of another. */
export const kindOf = (moment: Moment): 'price_alerts' | 'orders' => (moment === 'alert' || moment === 'home' ? 'price_alerts' : 'orders');

export function canOf(told: Telling | null, moment: Moment, host: PushHost = browserHost()): Can {
  if (!told) return 'unread';
  const push = told.ways.find((one) => one.way === 'push');
  if (!push || push.state === 'off') return 'cant';
  if (push.state === 'on' && push.here) {
    // No switch for a kind holds these back.
    if (moment === 'protected' || moment === 'leave') return 'here';
    const kind = told.about.find((one) => one.id === kindOf(moment));
    return kind?.can.includes('push') && !kind.on.includes('push') ? 'quiet' : 'here';
  }
  if (isIosNonStandalone(host)) return 'iphone';
  const allowed = readPermission(host);
  return allowed === 'denied' ? 'blocked' : allowed === 'unsupported' ? 'never' : 'ask';
}

/** Another device of theirs hears us already, and each one is asked for itself. */
export const hearsElsewhere = (told: Telling | null): boolean => (told?.ways.find((one) => one.way === 'push')?.others ?? 0) > 0;

type System = 'iphone' | 'ipad' | 'android' | 'mac' | 'windows' | 'other';
export interface Device {
  readonly system: System;
  /** "phone", "Mac", as it stands after "this". */
  readonly name: string;
  readonly browser: string;
}
export function deviceOf({ navigator: nav }: PushHost = browserHost()): Device {
  const ua = nav.userAgent ?? '',
    /** An iPad says that it is a Mac, and no Mac has a screen for ten fingers. */
    pad = /iPad/.test(ua) || (/Macintosh/.test(ua) && (nav.maxTouchPoints ?? 0) > 1),
    system: System = /iPhone|iPod/.test(ua)
      ? 'iphone'
      : pad
        ? 'ipad'
        : /Android/.test(ua)
          ? 'android'
          : /Mac/.test(ua)
            ? 'mac'
            : /Windows/.test(ua)
              ? 'windows'
              : 'other',
    name =
      system === 'iphone' || (system === 'android' && /Mobile/.test(ua))
        ? 'phone'
        : system === 'ipad' || system === 'android'
          ? 'tablet'
          : system === 'mac'
            ? 'Mac'
            : system === 'windows'
              ? 'PC'
              : 'computer',
    browser = nav.brave
      ? 'Brave'
      : /Edg/.test(ua)
        ? 'Edge'
        : /Firefox|FxiOS/.test(ua)
          ? 'Firefox'
          : /Chrome|CriOS/.test(ua)
            ? 'Chrome'
            : 'Safari';
  return { system, name, browser };
}

/** The question, for what just happened. */
export function askOf(moment: Moment, { name }: Device, inside = false, too = false): string {
  const ask = `Shall we tell you on this ${name}${too ? ' too' : ''}`;
  if (moment === 'protected') return `You can stop a request only before it takes effect. ${ask}, also with the app closed?`;
  if (inside) return `${ask}?`;
  if (moment === 'alert' && !too) return `This alert rings only while the app is open. ${ask}?`;
  if (moment === 'home') return `You are on your home screen now. ${ask}?`;
  const of = {
    alert: 'when this alert rings',
    trade: 'when your stop closes the trade or it gets into danger',
    wait: 'about your order',
    danger: 'if this trade gets into danger',
    leave: 'if your trades are no longer covered',
  }[moment];
  return `${ask} ${of}, also with the app closed?`;
}

/** What to change after a no, which only the person can. */
export function allowOf({ system, browser }: Device): string {
  if (system === 'iphone' || system === 'ipad') return 'Open Settings, then Notifications, then INTAFACED, and allow them there.';
  if (browser === 'Safari') return 'Open Safari’s Settings, then Websites, then Notifications, and allow this page there.';
  if (system === 'android') return 'Select the icon beside the address, then Permissions, and allow notifications.';
  return 'Select the icon left of the address and allow notifications.';
}
/** Our message was taken and yet nobody saw it: then the system keeps it back. */
export function unseenOf({ system, browser }: Device): string {
  if (system === 'iphone' || system === 'ipad')
    return 'Open Settings, then Notifications, then INTAFACED, and see that they are allowed. A Focus keeps them quiet too.';
  if (system === 'android')
    return `Open Settings, then Apps, then ${browser}, then Notifications, and see that they are allowed. Do Not Disturb keeps them quiet too.`;
  if (system === 'mac') return `Open System Settings, then Notifications, then ${browser}, and allow them. A Focus keeps them quiet too.`;
  if (system === 'windows')
    return `Open Settings, then System, then Notifications, and turn on ${browser}. Do not disturb keeps them quiet too.`;
  return `See in the settings of your computer that ${browser} may show notifications.`;
}

/** Once at the first of these moments, and once more at the next alert. After that nobody is asked; the button beside an alert stays. */
export const asksAgain = (moment: Moment, before: number): boolean =>
  moment === 'home' || before === 0 || (before === 1 && moment === 'alert');

/** Where they were when an iPhone sent them to its home screen. The app there knows nothing of this page, so their account keeps it. */
export interface Place {
  readonly at: number;
  readonly to: Visit | null;
}
const KEPT_MS = 14 * 86_400_000;
/** It was asked for a moment ago and not for a whole season, and what it holds is a place. */
export const placeStands = (one: Place | null, now: number): one is Place =>
  !!one && typeof one === 'object' && typeof one.at === 'number' && now - one.at < KEPT_MS && now >= one.at - 60_000;
/** An app on an iPhone's home screen. */
export function onHomeScreen(host: PushHost = browserHost()): boolean {
  const { system } = deviceOf(host);
  return (system === 'iphone' || system === 'ipad') && !isIosNonStandalone(host);
}
