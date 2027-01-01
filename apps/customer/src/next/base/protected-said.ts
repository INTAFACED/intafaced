/** What is said of protected money in one line, by every screen and every refusal: only about an amount that is in there, and which date ends what. */
import type { Dec } from '../plug.ts';
import type { Account, Allowance } from '../plug/protected.ts';
import { cmp } from './dec.ts';

/** `sum`: how that screen writes dollars. Without friends somebody who loses the key loses the money, and that is no protection. */
export const protectedWords = (
  { inside, guardians, whole }: Pick<Account, 'inside' | 'guardians' | 'whole'>,
  sum: (of: Dec) => string,
): string => {
  if (inside === null) return 'What is protected can’t be read right now';
  if (cmp(inside, '0.01') < 0) return 'Nothing is protected yet';
  const much = whole ? sum(inside) : `At least ${sum(inside)}`;
  return guardians.length > 0 ? `${much} is protected` : `${much} is in it, and no friend can bring you back`;
};

/** Said where the account is made, and at the account for as long as it is so. */
export const UNWARNED = 'Our warnings about it aren’t on yet, not even while the app is open.';
/**
 * How far a warning about their own reaches with the app closed. `here`: to this device, `elsewhere`: to another one of theirs. `off`: notifications are off.
 * `cant`: this device or our service has no way to. `unproven`: on, but our service doesn't know by its key that the account is theirs, and tells nobody else.
 */
export type Reach = 'here' | 'elsewhere' | 'off' | 'cant' | 'unproven' | 'unread';
const OTHERS_OPEN = 'Friends and heir hear of it only while their app is open.';
/** Said wherever somebody would count on a warning. */
export const REACHES: Readonly<Record<Reach, string>> = {
  here: `They reach this device with the app closed too. ${OTHERS_OPEN}`,
  elsewhere: `With the app closed they reach your other device, not this one. ${OTHERS_OPEN}`,
  off: `Notifications are off on this device, so they reach you only while the app is open. ${OTHERS_OPEN}`,
  cant: `This device can’t show them while the app is closed, so they reach you only while it is open. ${OTHERS_OPEN}`,
  unproven: `They reach you only while the app is open until you connect the main key here once. ${OTHERS_OPEN}`,
  unread: `While the app is open. Whether they reach this device with the app closed can’t be read right now. ${OTHERS_OPEN}`,
};
/** The same for whoever helps, or inherits. */
export const ONLY_OPEN_FRIEND =
  'We can tell you of it only while the app is open. While it is closed nothing reaches you yet, so your friend has to call you.';
/** While they have frozen everything: what our service holds back until they open it again, and what works all the same. */
export const FROZEN_HOLDS =
  'You froze everything. Until you open it again, our app takes nothing out of your protected money and loosens nothing.';
export const FROZEN_WORKS = 'You can still stop everything here, which holds on the network too, and get back in with your friends.';
/** A freeze is ours and the network knows nothing of it, so nobody may count on more. `isHeld`: the wallet we made opens with their sign-in, so it asks our service before it signs. */
export const frozenReach = (isHeld: boolean): string =>
  `A freeze doesn’t stop whoever goes to the network without our app. With your main key they can take your limit a day, and more after the wait if you don’t stop it. ${
    isHeld
      ? 'The wallet we made for you gives nothing away meanwhile, but one that you brought, or whose key you took out, can.'
      : 'The same goes for a wallet that opens with a passkey, one that you brought, or one whose key you took out.'
  } “Stop everything” holds there too.`;
/** Its keeper obeys its passkey and not us, so a freeze holds only what our own pages ask of it. */
export const passkeyReach = (frozen: boolean): string =>
  `A freeze doesn’t lock it: whoever can use its passkey can still send from it without our app. If that may be somebody else, ${frozen ? 'unfreeze your account and send your money to another wallet' : 'send your money to another wallet first'}.`;
/** At an account that is there, where the wallet that is open here only signs. */
export const CANT_SEND = 'Your wallet can’t send this yet.';
/** Before the first step, by the one rule in the engine: nothing begins with a wallet that can't send, or of which nobody knows it. */
export const NOT_YET = 'Your wallet can’t send yet. Protected money begins with it as soon as it can.';
/** The same for a wallet they brought, while only the one we make can be the everyday one. */
export const BROUGHT_LATER =
  'For now protected money goes only with the wallet we make for you here; for one that you bring, it comes later.';
/** To the heir, while no wallet can own an account yet. */
export const HEIR_LATER = 'Asking for an account as its heir isn’t open yet; it comes later.';
/** To whoever names one meanwhile. */
export const NAMED_FOR_LATER = 'They can’t ask for it yet: that part comes later';
/** Two networks can go by one name and number: ours for trying things, and the public one that a wallet somebody brought asks. Between them nothing arrives. */
export const elsewhereWords = (network: string): string =>
  `The wallet that is open here is on another network than protected money, though both are called ${network}. What it sends never arrives here, so nothing goes out from it. Open the wallet we made with you instead.`;
/** On the way back into an account that stands, which goes on without that wallet. */
export const BY_ITSELF =
  'Your everyday wallet isn’t open here or can’t send yet. This goes on without it. If your main key has too little for the network’s fee, the next step says so.';
export const NOT_OPEN = 'Open your everyday wallet here first. Protected money begins with a wallet that is open and can send.';

const UNITS = [
  [86_400, 'day'],
  [3600, 'hour'],
  [60, 'minute'],
  [1, 'second'],
] as const;
const count = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? '' : 's'}`;
/** A wait as it is, never rounded: the same one is said in several places, and somebody plans by it. */
export function long(seconds: number): string {
  const whole = Math.ceil(seconds),
    [size, unit] = UNITS.find(([one]) => whole >= one && whole % one === 0 && whole / one < 300) ?? [0, ''];
  if (size > 0) return count(whole / size, unit);
  let left = whole;
  const parts = UNITS.flatMap(([one, name]) => {
    const n = Math.floor(left / one);
    left -= n * one;
    return n > 0 ? [count(n, name)] : [];
  });
  return parts.join(' ') || count(0, 'second');
}

/** Why nothing should be sent into it now: whoever gets the account gets that too. Null: nothing speaks against it. */
export function closedWords({
  next,
  heir,
  restsUntil,
  waiting,
  everyday,
}: Pick<Account, 'next' | 'heir' | 'restsUntil' | 'waiting' | 'everyday'>): string | null {
  if (next) return 'Somebody is to take this account over. Deposit nothing before that is over.';
  if (heir?.opens != null) return 'Your heir has asked for this account. Show first that you are there, and deposit nothing before that.';
  if (restsUntil !== null) return 'It isn’t settled yet whose account this is, so nothing leaves it. Deposit nothing before that is over.';
  const goes = waiting.some(
    ({ deed }) =>
      deed.what === 'leave' ||
      deed.what === 'main key' ||
      deed.what === 'unknown' ||
      (deed.what === 'pay' && deed.to.address.toLowerCase() !== everyday?.toLowerCase()),
  );
  return goes ? 'A pending request can take the money out again. Confirm or stop it first, and deposit nothing before that.' : null;
}

/**
 * While nothing leaves. Two times end two things, and they can lie weeks apart: from the first the new key can take the account over, and on the second
 * a claim that nobody finished lapses. After a stop there is one, and no claim. Null: money can leave.
 */
export function restsWords(
  { now, next, restsUntil }: Pick<Account, 'now' | 'next' | 'restsUntil'>,
  at: (ms: number) => string,
): string | null {
  if (restsUntil === null) return null;
  if (next?.by !== 'guardians') return `The claim was stopped. Nothing leaves until ${at(restsUntil)}.`;
  const lapses = `a claim that nobody finishes lapses on ${at(next.until)}`;
  return now < next.from
    ? `Nothing leaves now. The new key can take the account over from ${at(next.from)}. If it doesn’t, ${lapses}.`
    : `Nothing leaves until the new key takes the account over. It can now. If it doesn’t, ${lapses}.`;
}

/** Something is in it, and somebody else than its owner's key can take it out now, or soon. That is what the one stop ends on the network. Allowances that
 *  couldn't be read may be there: a stop too many does no harm. */
export const toStop = (one: Pick<Account, 'inside' | 'everyday' | 'waiting' | 'next' | 'allowances' | 'now'>): boolean =>
  (one.inside === null || cmp(one.inside, '0.01') >= 0) &&
  (one.everyday !== null || one.waiting.length > 0 || one.next?.by === 'main key' || one.allowances === null || running(one).length > 0);
/** The allowances that can still take something, today or later. */
export const running = ({ allowances, now }: Pick<Account, 'allowances' | 'now'>): readonly Allowance[] =>
  allowances?.filter((one) => one.until > now && cmp(one.total, '0') > 0) ?? [];
/** Whether the everyday wallet pays now: one is named, and neither is its time over nor the coin another one than its terms are for. */
export const paysDaily = (
  { everyday, everydayUntil, everydayFor, now }: Pick<Account, 'everyday' | 'everydayUntil' | 'everydayFor' | 'now'>,
  asset?: string,
): boolean =>
  everyday !== null &&
  (everydayUntil === undefined || (everydayUntil > now && (asset === undefined || everydayFor?.includes(asset) !== false)));
/** What this device stops it with first: the everyday wallet itself, which asks for no face and is there when a passkey isn't, else the key that owns it.
 *  Null: with nothing. `onlySigns`: the wallet here can't send. */
export function stopsWith(one: Pick<Account, 'key' | 'everydayHere'>, onlySigns: boolean): 'main key' | 'wallet' | null {
  if (one.everydayHere && !onlySigns) return 'wallet';
  return one.key === 'main' ? 'main key' : one.key === 'wallet' && !onlySigns ? 'wallet' : null;
}
/** Only the key that owns it ends with its stop what friends began. From the everyday wallet their claim goes on. */
export const endsClaim = ({ key, next }: Pick<Account, 'key' | 'next'>): boolean =>
  (key === 'main' || key === 'wallet') && next?.by === 'guardians' && !next.overrules;
