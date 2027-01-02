/** What is said of protected money in one line, by every screen and every refusal: only about an amount that is in there, and which date ends what. */
import type { Dec } from '../plug.ts';
import type { Account, Allowance } from '../plug/protected.ts';
import { cmp } from './dec.ts';

/** `sum`: how that screen writes dollars. Without friends somebody who loses the key loses the money, and that is no protection. */
export const protectedWords = (
  { inside, guardians, whole }: Pick<Account, 'inside' | 'guardians' | 'whole'>,
  sum: (of: Dec) => string,
): string => {
  if (inside === null) return 'Protected balance can’t be read right now';
  if (cmp(inside, '0.01') < 0) return 'Nothing is protected yet';
  const much = whole ? sum(inside) : `At least ${sum(inside)}`;
  return guardians.length > 0 ? `${much} is protected` : `${much} inside, no friends for recovery`;
};

/** Said where the account is made, and at the account for as long as it is so. */
export const UNWARNED = 'Our warnings for it aren’t on yet, not even with the app open.';
/**
 * How far a warning about their own reaches with the app closed. `here`: to this device, `elsewhere`: to another one of theirs. `off`: notifications are off.
 * `cant`: this device or our service has no way to. `unproven`: on, but our service doesn't know by its key that the account is theirs, and tells nobody else.
 */
export type Reach = 'here' | 'elsewhere' | 'off' | 'cant' | 'unproven' | 'unread';
const OTHERS_OPEN = 'Friends and your heir are warned only while their app is open.';
/** Said wherever somebody would count on a warning. */
export const REACHES: Readonly<Record<Reach, string>> = {
  here: `Warnings reach this device, also with the app closed. ${OTHERS_OPEN}`,
  elsewhere: `With the app closed, warnings reach your other device, not this one. ${OTHERS_OPEN}`,
  off: `Notifications are off on this device. Warnings reach you only while the app is open. ${OTHERS_OPEN}`,
  cant: `This device can’t show warnings with the app closed. They reach you only while it is open. ${OTHERS_OPEN}`,
  unproven: `Warnings reach you only while the app is open, until you connect the main key here once. ${OTHERS_OPEN}`,
  unread: `Warnings reach you while the app is open. Whether they do with the app closed can’t be read right now. ${OTHERS_OPEN}`,
};
/** The same for whoever helps, or inherits. */
export const ONLY_OPEN_FRIEND =
  'We can warn you only while the app is open. With it closed nothing reaches you, so your friend has to call you.';
/** While they have frozen everything: what our service holds back until they open it again, and what works all the same. */
export const FROZEN_HOLDS =
  'Your account is frozen. Until you unfreeze it, our app withdraws nothing from your protected money and loosens none of its limits.';
export const FROZEN_WORKS = 'You can still use “Stop everything”, which also works on the network, and recover with your friends.';
/** A freeze is ours and the network knows nothing of it, so nobody may count on more. `isHeld`: the wallet we made opens with their sign-in, so it asks our service before it signs. */
export const frozenReach = (isHeld: boolean): string =>
  `A freeze only covers our app. On the network, someone with your main key can take your daily limit, and more after the wait unless you stop it. ${
    isHeld
      ? 'The wallet we made for you sends nothing while frozen. A wallet you connected, or one whose key you exported, still can.'
      : 'The same goes for a passkey wallet, a wallet you connected, or one whose key you exported.'
  } “Stop everything” works on the network too.`;
/** Its keeper obeys its passkey and not us, so a freeze holds only what our own pages ask of it. */
export const passkeyReach = (frozen: boolean): string =>
  `A freeze doesn’t lock this wallet: anyone who can use its passkey can still send from it without our app. If someone else might have it, ${frozen ? 'unfreeze your account and send your money to another wallet' : 'send your money to another wallet first'}.`;
/** At an account that is there, where the wallet that is open here only signs. */
export const CANT_SEND = 'Your wallet can’t send this yet.';
/** Whether paying with the everyday wallet still keeps the heir out: for a time after the main key was last used, by the network's own clock. */
export const everydayShows = ({ heir, now }: Pick<Account, 'heir' | 'now'>): boolean =>
  heir?.everydayShows === undefined || now < heir.everydayShows;
export const ONLY_MAIN_SHOWS = 'Your everyday wallet no longer shows that you are active.';
/**
 * The coins that leave at once each day. One coin has a daily limit: a second one would come on top of it, and the number somebody chose would no longer be
 * what can go in a day. A higher limit that was asked for counts as one.
 */
export const limited = ({ coins, waiting }: Pick<Account, 'coins' | 'waiting'>): readonly string[] => [
  ...new Set([
    ...coins.filter((one) => cmp(one.aDay, '0') > 0).map((one) => one.asset),
    ...waiting.flatMap(({ deed }) => (deed.what === 'limit' && cmp(deed.aDay, '0') > 0 ? [deed.asset] : [])),
  ]),
];
/** What somebody asks for who types a daily limit. Lowering it lifts nothing, so what one address can get stays where it is lower already. */
export const limitOf = (now: Pick<Account['coins'][number], 'aDay' | 'perPayee'> | undefined, aDay: Dec): { aDay: Dec; perPayee: Dec } => ({
  aDay,
  perPayee: now && cmp(aDay, now.aDay) < 0 && cmp(now.perPayee, aDay) < 0 ? now.perPayee : aDay,
});
/** Before the first step, by the one rule in the engine: nothing begins with a wallet that can't send, or of which nobody knows it. */
export const NOT_YET = 'Your wallet can’t send yet. You can set up protected money once it can.';
/** The same for a wallet they brought, while only the one we make can be the everyday one. */
export const BROUGHT_LATER = 'Protected money works only with the wallet we make for you. Wallets you connect aren’t supported yet.';
/** To the heir, while no wallet can own an account yet. */
export const HEIR_LATER = 'An heir can’t request an account yet.';
/** To whoever names one meanwhile. */
export const NAMED_FOR_LATER = 'Heirs can’t request an account yet';
/** Two networks can go by one name and number: ours for trying things, and the public one that a wallet somebody brought asks. Between them nothing arrives. */
export const elsewhereWords = (network: string): string =>
  `The wallet open here is on a different network, though both are called ${network}. Nothing it sends would arrive, so nothing was sent. Open your INTAFACED wallet instead.`;
/** On the way back into an account that stands, which goes on without that wallet. */
export const BY_ITSELF =
  'Your everyday wallet isn’t open here or can’t send yet. You can continue without it. If your main key can’t cover the network fee, the next step says so.';
export const NOT_OPEN = 'Open your everyday wallet here first. Protected money needs an open wallet that can send.';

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
  if (next) return 'A takeover of this account is pending. Don’t deposit until it is settled.';
  if (heir?.opens != null) return 'Your heir requested this account. Confirm that you are here before you deposit.';
  if (restsUntil !== null) return 'Ownership of this account is disputed, and nothing can be withdrawn. Don’t deposit until it is settled.';
  const goes = waiting.some(
    ({ deed }) =>
      deed.what === 'leave' ||
      deed.what === 'main key' ||
      deed.what === 'unknown' ||
      (deed.what === 'pay' && deed.to.address.toLowerCase() !== everyday?.toLowerCase()),
  );
  return goes ? 'A pending request can withdraw this money. Confirm or stop it before you deposit.' : null;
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
  if (next?.by !== 'guardians') return `The claim was stopped. No withdrawals until ${at(restsUntil)}.`;
  const lapses = `the claim expires on ${at(next.until)}`;
  return now < next.from
    ? `Withdrawals are blocked. The new key can take over the account from ${at(next.from)}. Otherwise ${lapses}.`
    : `Withdrawals are blocked until the new key takes over the account. It can now. Otherwise ${lapses}.`;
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
