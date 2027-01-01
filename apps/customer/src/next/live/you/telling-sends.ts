/** What somebody presses about how alerts reach them: one kind of notice, and this device. It comes with everything else that can be changed (`acts.ts`). */
import {
  pushKey,
  registerTarget,
  removeTarget,
  setCategoryPref,
  setMute,
  targets,
  verifyTarget,
} from '../../../features/notifications/screen/notify-api';
import {
  browserHost,
  clearPushOwner,
  currentDeviceEndpoint,
  isBraveBrowser,
  readPermission,
  unsubscribeDevice,
  writePushOwner,
  type PushHost,
} from '../../../features/notifications/screen/push-device';
import { BRAVE_RESTART_NOTE, isIosNonStandalone, pushDeviceGuidance } from '../../../features/notifications/screen/push-guidance';
import { askPermission, deviceAddress, waitForVerifyCode } from '../../../features/notifications/screen/push-setup';
import { NOTIFY_TELEGRAM_LINK_CODE, NOTIFY_TELEGRAM_UNLINK } from '@intafaced/contracts/notify-telegram-procedures';
import type { ApiClient } from '../../../shared/api';
import type { Answer, Way } from '../../plug/person';
import { done, failed, refused } from './parts';
import { enabling, hearers, readLocalPushBrave, readLocalPushEndpoint, setLocalPushEndpoint, type Told } from './telling';
import { cellOf } from './telling-words';

/** One switch. The service answers with how all of them stand now, so nobody is told "saved" for a choice it didn't take. */
export async function tellAbout(api: ApiClient, now: Told | null, id: string, way: Way, on: boolean): Promise<Answer> {
  const channel = cellOf(way),
    row = now?.rows.find((r) => r.category === id && r.channel === channel);
  if (!row || !channel) return refused('no_such_notice', 'This can’t be chosen here.');
  if (row.locked) return refused('always_told', 'We always tell you about your account. That can’t be turned off.');
  const answer = await setCategoryPref(api, { category: row.category, channel, enabled: on });
  if (!answer.ok) return failed(answer);
  if (!answer.data.rows.some((r) => r.category === id && r.channel === channel && r.enabled === on))
    return refused('not_taken', 'The service didn’t take that. It is as it was.');
  return done(on ? 'You are told again from now on.' : 'You aren’t told about it any more.');
}

const LINK_EVERY_MS = 3_000;

/** The address that links their chat. While the code in it works we look whether they did it, so that the page shows it by itself. */
export async function linkTelegram(api: ApiClient, look: () => boolean): Promise<Answer> {
  const answer = await api.call(NOTIFY_TELEGRAM_LINK_CODE, undefined);
  if (!answer.ok) return failed(answer);
  const { link, command, expiresAt } = answer.data;
  const ends = Date.parse(expiresAt);
  const next = (): void => {
    if (Date.now() < ends && look()) setTimeout(next, LINK_EVERY_MS);
  };
  setTimeout(next, LINK_EVERY_MS);
  return link
    ? { result: 'done', words: 'Press Start there. The address works once, for five minutes.', opens: link }
    : done(`Send this to our bot on Telegram: ${command}`);
}

export async function unlinkTelegram(api: ApiClient): Promise<Answer> {
  const answer = await api.call(NOTIFY_TELEGRAM_UNLINK, undefined);
  return answer.ok ? done('Nothing more comes on Telegram.') : failed(answer);
}

/** A push service can answer "gone" for the first seconds of a good new address, so the same address is asked again for this long. */
const YOUNG_ADDRESS_MS = 24_000;
const ASK_AGAIN_MS = 3_000;

/** Stops when this browser gave the address up meanwhile (signed out, switched off, somebody else signed in). */
async function registerDevice(api: ApiClient, sub: { readonly address: string; readonly endpoint: string }) {
  const until = Date.now() + YOUNG_ADDRESS_MS;
  for (;;) {
    const reg = await registerTarget(api, { channel: 'push', address: sub.address });
    if (!reg.ok || reg.data.code !== 'channel.address_not_ready' || Date.now() >= until) return reg;
    await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
    if (readLocalPushEndpoint() !== sub.endpoint) return reg;
  }
}

export type EnablePushResult =
  { readonly kind: 'answer'; readonly answer: Answer } | { readonly kind: 'needs_code'; readonly words: string };

/** Subscribes this browser for Web Push, sends the real verification push, and auto-confirms when `push-sw.js` hears it. */
export async function enablePushDevice(
  api: ApiClient,
  userId: string,
  host: PushHost = browserHost(),
  { verifyWaitMs = 15_000 }: { verifyWaitMs?: number } = {},
): Promise<EnablePushResult> {
  if (isIosNonStandalone(host)) {
    return { kind: 'answer', answer: refused('iphone_home_screen', pushDeviceGuidance('iphone')) };
  }
  const initialPerm = readPermission(host);
  if (initialPerm === 'unsupported') {
    return { kind: 'answer', answer: refused('push_unsupported', pushDeviceGuidance('unsupported')) };
  }
  if (initialPerm === 'denied') {
    return { kind: 'answer', answer: refused('push_denied', pushDeviceGuidance('denied')) };
  }
  const keyRes = await pushKey(api);
  if (!keyRes.ok) return { kind: 'answer', answer: failed(keyRes) };
  if (!keyRes.data.publicKey) {
    return { kind: 'answer', answer: refused('push_unavailable', 'Device alerts aren’t available on this server yet.') };
  }
  const perm = await askPermission(host);
  if (perm !== 'granted') {
    return { kind: 'answer', answer: refused('push_denied', pushDeviceGuidance('denied')) };
  }

  enabling.begins(userId);
  // Subscribe first so slow cold-profile GCM/SW registration never eats into the verification wait window.
  let waiting: ReturnType<typeof waitForVerifyCode> | null = null;
  try {
    const sub = await deviceAddress(host, keyRes.data.publicKey);
    if (!sub.ok) {
      return { kind: 'answer', answer: refused(sub.code, sub.words) };
    }
    writePushOwner(userId);
    setLocalPushEndpoint(sub.endpoint);
    // Start listening before registerTarget so a fast verification push cannot race ahead of the listener,
    // and arm the timeout only once the server confirms the verification push was sent.
    waiting = waitForVerifyCode(host, verifyWaitMs, { autoStart: false });
    const reg = await registerDevice(api, sub);
    if (!reg.ok) {
      waiting.cancel();
      return { kind: 'answer', answer: failed(reg) };
    }
    if (reg.data.status !== 'sent') {
      waiting.cancel();
      const words =
        reg.data.code === 'channel.register_rate_limited'
          ? 'Too many tries. Wait a few minutes, then try again.'
          : 'Could not reach this device yet. Try again.';
      return {
        kind: 'answer',
        answer: refused(reg.data.code ?? 'push_not_sent', words),
      };
    }
    waiting.arm(verifyWaitMs);
    const code = await waiting.promise;
    if (code) {
      const confirmed = await verifyPushCode(api, code, await isBraveBrowser(host));
      return { kind: 'answer', answer: confirmed };
    }
    return {
      kind: 'needs_code',
      words: 'Type the 6-digit code from the notification we just sent to this device.',
    };
  } finally {
    waiting?.cancel();
    enabling.ends(userId);
  }
}

export async function verifyPushCode(api: ApiClient, code: string, brave = readLocalPushBrave()): Promise<Answer> {
  const clean = code.trim();
  if (!/^\d{6}$/.test(clean)) return refused('code', 'Type the 6-digit code from the notification.', { field: 'code' });
  const ver = await verifyTarget(api, { channel: 'push', code: clean });
  if (!ver.ok) return failed(ver, 'code');
  if (!ver.data.verified) {
    return refused(ver.data.code ?? 'invalid_code', 'That code didn’t match. Try again.', { field: 'code' });
  }
  await setMute(api, 'push', false).catch(() => {});
  return done(brave ? `Alerts are on for this device. ${BRAVE_RESTART_NOTE}` : 'Alerts are on for this device.');
}

/** Turns off push alerts on this device and removes the browser subscription. */
export async function disablePushDevice(api: ApiClient, host: PushHost = browserHost()): Promise<Answer> {
  const endpoint = (await currentDeviceEndpoint(host)) ?? readLocalPushEndpoint();
  const removed = endpoint === null ? null : await removeTarget(api, 'push', endpoint);
  await unsubscribeDevice(host);
  clearPushOwner();
  setLocalPushEndpoint(null);
  if (removed && !removed.ok) return failed(removed);
  return done('Alerts are off for this device.');
}

/** Ends them on every other device, also on one that is lost. */
export async function disableOtherDevices(api: ApiClient, host: PushHost = browserHost()): Promise<Answer> {
  const [rows, own] = await Promise.all([targets(api), currentDeviceEndpoint(host)]);
  if (!rows.ok) return failed(rows);
  const push = rows.data.find((row) => row.channel === 'push');
  const ends = hearers(push?.address, push?.devices).filter((endpoint) => endpoint !== own);
  const answers = await Promise.all(ends.map((endpoint) => removeTarget(api, 'push', endpoint)));
  const wrong = answers.find((answer) => !answer.ok);
  return wrong && !wrong.ok ? failed(wrong) : done('Your other devices hear nothing from us any more.');
}
