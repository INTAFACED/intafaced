/**
 * What a wallet may be asked to sign for something that is bought by its link, whoever buys it: here with an account or on the page without one. The
 * fields of a message are checked by `live/pay/may-sign.ts`. This says whether its days are the ones that the person read. Null: they are.
 */
import {
  ADDRESS_WAITS_SECONDS,
  FIRST_MINUTES,
  TEST_NETWORKS,
  type Came,
  type Every,
  type Purchase,
  type ToSend,
  type ToSign,
} from '@intafaced/get-paid-contract';
import { REAL_DOLLARS } from '@intafaced/get-paid-contract/real-dollars';
import { units, wrongWith } from '../live/pay/may-sign';

const MINUTE = 60_000,
  HOUR = 60 * MINUTE,
  DAY = 24 * HOUR,
  /** How far the clock of this device may be off. */
  OFF = 10 * MINUTE,
  /** So long somebody has to send what they signed from their own wallet (`THEIR_TIME` in svc-get-paid). */
  SOON = 10 * MINUTE;
/** From one payment to the next, at least and at most, and how long each can be taken. The first of the shortest ones lasts longer. */
const APART: Record<Every, { least: number; most: number; open: number }> = {
  month: { least: 28 * DAY, most: 31 * DAY, open: 3 * DAY },
  week: { least: 7 * DAY, most: 7 * DAY, open: DAY },
  minute: { least: MINUTE, most: FIRST_MINUTES * MINUTE, open: FIRST_MINUTES * MINUTE },
};
const OTHER_DAYS = 'The payment date in the signing request isn’t the one shown. Nothing was signed.';

export interface Read {
  readonly wallet: string;
  /** Whose link it is. */
  readonly to: string;
  readonly amount: string;
  readonly every: Every | null;
  readonly network: { readonly chainId: number; readonly token: string };
  readonly freeDays: number;
  /** Their leader keeps a place for them, so its first payment has a day of its own. This is the one that stood on their screen, in milliseconds. */
  readonly begins?: number;
  /** The money comes from an exchange, and the time it pays for begins with it. So each payment can be taken for that much longer. */
  readonly waits?: boolean;
  /** Their own wallet sends it right away, so it can be taken for ten minutes and no longer. */
  readonly sends?: boolean;
}
/** A build for real money may ask for the real dollars, by their own contract on their own network. Every other build and every other contract is refused. */
const mayPayOn = ({ chainId, token }: Read['network']): boolean =>
  chainId in TEST_NETWORKS ||
  (import.meta.env['VITE_MONEY'] === 'real' && chainId === REAL_DOLLARS.chainId && token.toLowerCase() === REAL_DOLLARS.token);
/** The day of its first payment, as it stands on their screen: a lower price is signed for that very day. */
export const beginsAt = ({ payments }: Pick<Purchase, 'payments'>): number | undefined => {
  const first = payments.find((p) => p.n === 1);
  return first === undefined ? undefined : Date.parse(first.startsAt);
};
function wrongDays(
  all: readonly { readonly n: number; readonly from: number; readonly until: number }[],
  { every, freeDays, begins: shown, waits = false, sends = false }: Read,
): string | null {
  const now = Date.now(),
    longer = waits ? ADDRESS_WAITS_SECONDS[every ?? 'once'] * 1000 : 0,
    [first] = all;
  if (!first) return OTHER_DAYS;
  if (every === null)
    return all.length === 1 && first.until > now - OFF && first.until <= now + (sends ? SOON : HOUR) + longer + OFF ? null : OTHER_DAYS;
  const { least, most, open } = APART[every];
  const inRow = all.every((p, i) => {
    const before = all[i - 1];
    // A month that was dropped in between leaves a gap, and none ever comes too early.
    const since = before === undefined ? null : (p.from - before.from) / (p.n - before.n);
    return (
      p.until > p.from &&
      p.until - p.from <= Math.max(open, p.n === 1 && waits ? HOUR : 0) + longer &&
      (since === null || (since >= least && since <= most))
    );
  });
  // Nothing begins before the free days are over, and the first one is never later than the time one payment lasts. Whoever read a day signs that one, for
  // as long as it can still be taken: the price can fall while its payment is due.
  const begins =
    first.n === 1
      ? shown !== undefined
        ? first.from === shown && first.from >= now - Math.max(open, HOUR) - longer - OFF
        : first.from >= now + freeDays * DAY - HOUR - OFF && first.from <= now + freeDays * DAY + most + OFF
      : first.from >= now - open - longer - OFF;
  return inRow && begins ? null : OTHER_DAYS;
}
/** It fell due while their account was frozen, so its yes has to say that they want it now. */
export const isKeptBack = ({ payments }: Pick<Purchase, 'payments'>, id: string): boolean =>
  payments.some((p) => p.id === id && p.why === 'frozen');
/**
 * What of it is signed by somebody who goes on with a purchase, and no month that they weren't told of. They were asked for a lower price: the ones that
 * they signed already, and nothing where that has been done meanwhile. Otherwise as many new ones as they chose.
 */
export function toGoOn(
  toSign: readonly ToSign[],
  { now, shown, months }: { now: Pick<Purchase, 'payments'>; shown: Pick<Purchase, 'asks'>; months: number },
): readonly ToSign[] {
  // What fell due in a freeze is paid alone, and nothing else is signed by the same press.
  if (shown.asks === 'skipped') return toSign.filter(({ id }) => isKeptBack(now, id));
  const again = toSign.filter(({ id }) => now.payments.some((p) => p.id === id && p.state !== 'to_sign'));
  return shown.asks === 'cheaper' ? again : again.length > 0 ? [] : toSign.slice(0, months);
}
/** The number a payment has at the token follows from the payment, so signing the same one again never pays twice. */
async function numberOf(payment: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`get-paid:number:${payment}`));
  return `0x${Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')}`;
}
const theirNumbers = async (toSign: readonly ToSign[]): Promise<boolean> =>
  (await Promise.all(toSign.map(async (one) => (await numberOf(one.id)) === one.typedData.message['nonce']?.toLowerCase()))).every(Boolean);

export async function wrongToBuy(toSign: readonly ToSign[], purchase: Pick<Purchase, 'payments'>, read: Read): Promise<string | null> {
  const rows = toSign.map((one) => purchase.payments.find((p) => p.id === one.id));
  if (rows.some((p) => p === undefined) || !(await theirNumbers(toSign))) return OTHER_DAYS;
  const days = rows.flatMap((p) => (p ? [{ n: p.n, from: Date.parse(p.startsAt), until: Date.parse(p.payBefore) }] : []));
  return (
    wrongWith(toSign, {
      amount: read.amount,
      times: toSign.length,
      from: read.wallet,
      chainId: read.network.chainId,
      token: read.network.token,
      real: REAL_DOLLARS,
      to: read.to,
      when: days.map((d) => ({ from: read.every === null ? null : d.from, until: d.until })),
    }) ?? wrongDays(days, read)
  );
}
/** `transferWithAuthorization` with the signature in one piece: six words, where the signature begins, its length, and its 65 bytes. */
const PAYS = /^0xcf092995((?:[0-9a-f]{64}){11})$/;
/**
 * The same once more before their own wallet sends it, because a wallet shows little of what it hands to the token: it is the payment that they signed,
 * from this wallet to that seller, for this amount and no longer than they read, and it goes to the dollars themselves. `signature`: what they signed, where
 * this browser still has it.
 */
export async function wrongToSend(
  send: ToSend,
  {
    wallet,
    to,
    amount,
    network,
    lasts,
    signature,
  }: Pick<Read, 'wallet' | 'to' | 'amount' | 'network'> & { lasts: 'minutes' | 'day'; signature?: string | undefined },
): Promise<string | null> {
  const words = PAYS.exec(send.data.toLowerCase())?.[1]?.match(/.{64}/g) ?? [],
    address = (of: string): string => of.slice(2).toLowerCase().padStart(64, '0'),
    word = (n: number): bigint => BigInt(`0x${words[n]}`);
  if (
    !mayPayOn(network) ||
    send.chainId !== network.chainId ||
    send.to.toLowerCase() !== network.token.toLowerCase() ||
    words.length !== 11
  )
    return 'What has to be sent isn’t this payment. Nothing was sent.';
  if (words[0] !== address(wallet)) return 'Another wallet signed this payment. Open that one.';
  const isInTime = word(3) === 0n && word(4) * 1000n <= BigInt(Date.now() + (lasts === 'day' ? DAY : SOON) + OFF),
    // Where the signature begins, and its 65 bytes.
    isOne = word(6) === 224n && word(7) === 65n,
    isTheirs = signature === undefined || words.slice(8).join('').slice(0, 130) === signature.slice(2).toLowerCase();
  return words[1] === address(to) &&
    word(2) === units(amount) &&
    `0x${words[5]}` === (await numberOf(send.payment)) &&
    isInTime &&
    isOne &&
    isTheirs
    ? null
    : 'What has to be sent isn’t this payment. Nothing was sent.';
}
/** Giving back pays the very wallet that this payment came from, and what is left at an address goes where its owner said: this much, once, within a day. */
export async function wrongToGiveBack(
  toSign: readonly ToSign[],
  payment: { readonly wallet: NonNullable<Came['wallet']> },
  read: Pick<Read, 'wallet' | 'amount' | 'network'>,
): Promise<string | null> {
  const until = Number(toSign[0]?.typedData.message['validBefore']) * 1000;
  if (!(until > Date.now() - OFF && until <= Date.now() + DAY + OFF) || !(await theirNumbers(toSign))) return OTHER_DAYS;
  return wrongWith(toSign, {
    amount: read.amount,
    times: 1,
    from: read.wallet,
    chainId: read.network.chainId,
    token: read.network.token,
    real: REAL_DOLLARS,
    to: payment.wallet,
    when: [{ from: null, until }],
  });
}
/** Stopping takes back a permission and moves nothing: payments of this very purchase, out of this very wallet, and nothing else. */
export async function wrongToStop(
  toSign: readonly ToSign[],
  purchase: Pick<Purchase, 'payments'>,
  read: Pick<Read, 'wallet' | 'network'>,
): Promise<string | null> {
  const same = (a: string | undefined, b: string): boolean => a?.toLowerCase() === b.toLowerCase();
  const own = new Set(purchase.payments.map((p) => p.id));
  const fits = toSign.every(
    ({ id, typedData: { domain, primaryType, types, message } }) =>
      own.has(id) &&
      primaryType === 'CancelAuthorization' &&
      Object.keys(types).every((name) => name === 'EIP712Domain' || name === 'CancelAuthorization') &&
      types['CancelAuthorization']?.map((f) => `${f.type} ${f.name}`).join() === 'address authorizer,bytes32 nonce' &&
      Object.keys(message).length === 2 &&
      same(message['authorizer'], read.wallet) &&
      domain.chainId === read.network.chainId &&
      same(domain.verifyingContract, read.network.token),
  );
  return mayPayOn(read.network) && fits && (await theirNumbers(toSign))
    ? null
    : 'The signing request isn’t a cancellation. Nothing was signed.';
}
