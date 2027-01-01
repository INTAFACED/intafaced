import type { ChannelTarget, TargetStore } from './channel-store.js';

/** The sign-ins of a person that are still live, by their family. Only svc-identity knows. */
export type LiveSignIns = (userId: string) => Promise<{ has(signIn: string): boolean } | 'unknown'>;

/** A service that starts again is back soon, and a price alert is sent once. */
const ASK_AGAIN_MS = 300;

/**
 * Which of a person's push devices hear us now: each one hears for the sign-in it is in, and ends with it, however that ended. Asked before every message,
 * so no way of ending a sign-in has to remember the devices. `unknown`: nobody could say, and then none of them is told until somebody can.
 */
export async function devicesThatHear(
  targets: Pick<TargetStore, 'endSignIns'>,
  liveSignIns: LiveSignIns,
  userId: string,
  devices: readonly ChannelTarget[],
): Promise<readonly ChannelTarget[] | 'unknown'> {
  const named = devices.flatMap((one) => (one.signIn ? [one.signIn] : []));
  if (named.length === 0) return [];
  const ask = () => liveSignIns(userId).catch(() => 'unknown' as const);
  let live = await ask();
  if (live === 'unknown') {
    await new Promise((resolve) => setTimeout(resolve, ASK_AGAIN_MS));
    live = await ask();
  }
  if (live === 'unknown') return 'unknown';
  const ended = [...new Set(named)].filter((signIn) => !live.has(signIn));
  // Whether its row goes now or next time: it isn't told.
  if (ended.length > 0) await targets.endSignIns(userId, ended).catch(() => undefined);
  return devices.filter((one) => one.signIn && live.has(one.signIn));
}
