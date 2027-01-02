import { dec, str } from '../../../data/decimal';
import { centsDown } from '../../base/cents.ts';
import { refusalCopy } from '../../../data/refusals';
import { isVenueBusyWords, type VenueEndReason } from '@intafaced/venue-contracts';
import type { ActionResult, VenueUp } from '../../../features/trade/plain';
import { wentNowhere, type ApiResult } from '../../../shared/api';
import { when } from '../../base/locale';
import { moment } from '../../base/reviews';
import type { Draft } from '../../plug';
import type { Offered } from '../access';
import { UNSENT } from '../later';
import { mostOfOurs, oursOn, type OurWay } from '../our-fee';
import { nextDay } from '../rest/met';
import { clock } from './names';

export { clock, coinOf } from './names';

export interface Refusal {
  readonly refused: string;
  readonly words: string;
  /** What the person has to allow first. */
  readonly allow?: Offered;
  /** Nobody refused it: something couldn't be read just now, so the same is worth asking again. */
  readonly passes?: true;
}
/** What the rules say of a figure they couldn't get. A market that the exchange doesn't list isn't one of them. */
const UNREAD = /(?:_unread|(?<!market)_unknown|\.(?:exchange|prices)_away|\.venue_down|\.no_reference_price|\.fee_unpublished)$/;
export const passes = ({ refused, passes: said, allow }: Refusal): boolean => !allow && (said === true || UNREAD.test(refused));
/** A read got no answer at all, or the door's own while a new version starts (never `uncertain`, which belongs to writes). */
export const readNoAnswer = (answer: ApiResult<unknown>): boolean => !answer.ok && (wentNowhere(answer) || answer.reason === 'unreachable');
/** No answer at all, or the door's own while a new version starts: the call never reached a service or got no reply. */
export const noAnswer = (answer: ApiResult<unknown>): boolean => readNoAnswer(answer) || (!answer.ok && answer.reason === 'uncertain');
/** No answer at all, one that nobody could read, or the door's own while a new version starts: the question went nowhere. */
export const unheard = (answer: Extract<ApiResult<unknown>, { ok: false }>): Pick<Refusal, 'passes'> =>
  noAnswer(answer) || answer.reason === 'invalid_response' ? { passes: true } : {};

/** An exact number as a person reads it: every digit it has, with thousands apart. */
export function shown(value: string): string {
  const amount = dec(value);
  if (amount === null) return value;
  const [whole = '0', fraction] = str(amount).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction ? `${grouped}.${fraction}` : grouped;
}

/** Money in cents, rounded away from good news: a loss is never shown smaller than it is. */
export function cents(value: string): string {
  const amount = dec(value);
  if (amount === null) return value;
  const down = centsDown(amount);
  const [whole = '0', fraction = ''] = str(down < 0n ? -down : down).split('.');
  return `${down < 0n ? '-' : ''}${shown(whole)}.${fraction.padEnd(2, '0')}`;
}

/** A copy took the place of the account that was reviewed, or it was cleared: in this tab, in another one or on another device. */
export const ANOTHER_ACCOUNT: Refusal = { refused: 'next.other_account', words: 'You switched accounts. Review it again.' };
/** In each browser's own words: a file of the app didn't come, as where a page stood open for longer than an update's files are kept. */
const NOT_LOADED = /dynamically imported module|importing a module script failed/i;
export const notLoaded = (why: unknown): boolean => NOT_LOADED.test(String(why));
/** Something here broke before anything left. Where only a reload helps, it says that: trying again would end the same way. */
export const brokeUnsent = (why: unknown, what = 'anything'): Refusal =>
  notLoaded(why) ? UNSENT : { refused: 'next.failed', words: `That went wrong before ${what} was sent.` };
/** The same after a step of this press had gone through already. `next.not_loaded` promises that nothing did, and a screen says so. */
const BROKE_PART_WAY: Refusal = {
  refused: 'next.broke_part_way',
  words: 'A part of the app didn’t load, so the rest wasn’t sent. Reload the page and review it again.',
};
export const partWay = (one: Refusal): Refusal => (one.refused === UNSENT.refused ? BROKE_PART_WAY : one);
export const STOPPED: Refusal = { refused: 'next.stopped', words: 'Stopped. Nothing was sent.' };
/** Check before asking for the last facts and again when they arrive, before the first write. */
export function staleReview(
  until: number,
  owner: string,
  current: string | null | undefined,
  stop: AbortSignal | undefined,
): Refusal | null {
  if (stop?.aborted) return STOPPED;
  if (Date.now() >= until) return { refused: 'next.review_old', words: 'Review expired. Nothing was sent. Review it again.' };
  if (current?.toLowerCase() !== owner.toLowerCase())
    return { refused: 'next.other_wallet', words: 'Another wallet is connected now. Nothing was sent. Review it again.' };
  return null;
}
/** Asked for before anything is sent, so these words don't say that nothing was. */
export const TRADING_FIRST: Refusal = {
  refused: 'trade.venue_session_needed',
  words: 'First allow this browser to send your orders, only this once. It can never withdraw.',
  allow: 'trading',
};
/** Whether a frozen account still gets out of a trade here: by its wallet's own signature, or by our service's. */
export const closesFrozen = (up: Pick<VenueUp, 'tradesSignedBy' | 'ownerSignsCloses' | 'serviceSignsCloses'> | null): boolean =>
  up?.tradesSignedBy === 'session_key' && (up.ownerSignsCloses === true || up.serviceSignsCloses === true);
/** Said instead of it in a frozen account, where our service gives no permission to trade. It names what was refused, and a way out only where there is one. */
export function frozenFirst(draft: Pick<Draft, 'do'> & { readonly market?: string }, up: Parameters<typeof closesFrozen>[0]): Refusal {
  const no = (words: string): Refusal => ({ refused: 'next.frozen', words });
  if (draft.do === 'close')
    return draft.market !== undefined && tradesCoins(draft.market)
      ? no('Your account is frozen, so this coin can’t be sold here.')
      : no('Your account is frozen, so this trade couldn’t be closed here. It stays open.');
  if (draft.do === 'close all') return no('Your account is frozen, so nothing could be closed here. Your trades stay open.');
  if (draft.do === 'cancel') return no('Your account is frozen, so nothing could be cancelled here. Nothing was sent.');
  return closesFrozen(up)
    ? no('Your account is frozen, so nothing new starts. You can still close a trade and take back an order that waits.')
    : no('Your account is frozen, so nothing new starts.');
}

/** Said with the step that allows trading here, when every place is taken. `name`: as the list of their devices calls it. Null: it isn't read yet. */
export const roomWords = (name: string | null, used: number | null): string =>
  ` Every place for a device is taken. ${name ?? 'The one you used longest ago'}${used === null ? '' : `, last used ${when(used)},`} has to be allowed again after this.`;
/** Every place is taken by something that runs, so nothing makes room by itself. */
export const NO_ROOM =
  ' The exchange has no place left for it, and none of the others is a browser of yours. End one you no longer need first.';

/** Our fee as the exchange takes it, in percent of what an order is worth: "0.05%". Null: we take none, or it can't be read. */
export function feeShare(up: Pick<VenueUp, 'builder'> | null, way: OurWay = 'trade'): string | null {
  const bps = dec(oursOn(up, way));
  return bps === null ? null : `${shown(str(bps / 100n))}%`;
}
/** The same for the button that agrees to all of them: their one yes reaches as far as the highest. */
export function feeAgreedTo(up: Pick<VenueUp, 'builder'> | null): string | null {
  const [usual, most] = [feeShare(up), dec(mostOfOurs(up))];
  const share = usual === null || most === null ? usual : `${shown(str(most / 100n))}%`;
  return share === null || share === usual ? usual : `up to ${share}`;
}
/** What somebody agrees to, before they do: the number stands in it. The exchange holds us to it, so more needs another yes of their wallet. */
export const feeWords = (up: Pick<VenueUp, 'builder'> | null): string => {
  const [share, waits, sale] = [feeShare(up), feeShare(up, 'waits'), feeShare(up, 'sale')];
  if (share === null) return 'What INTAFACED takes of an order can’t be read right now.';
  // Somebody new reads this before their first order: the most it can be is what they agree to, and a smaller share of some orders is no news to them.
  const less = waits !== null && (dec(waits.slice(0, -1)) ?? 0n) < (dec(share.slice(0, -1)) ?? 0n);
  const other = [
    ...(waits !== null && waits !== share && !less ? [`${waits} if it is post only`] : []),
    ...(sale !== null && sale !== share ? [`${sale} when you sell a coin you own`] : []),
  ];
  const all = [less ? `up to ${share} of an order` : `${share} of each order`, ...other];
  return `INTAFACED takes ${all.length < 2 ? all[0] : `${all.slice(0, -1).join(', ')} or ${all.at(-1)}`}. The exchange’s own fee comes on top. We can’t take more unless you agree again.`;
};
export const feeFirst = (up: Pick<VenueUp, 'builder'> | null): Refusal => ({
  refused: 'next.fee_not_allowed',
  words: `Agree to our fee first, only this once. ${feeWords(up)}`,
  allow: 'fee',
});
const orderFirst = (fee: string | null): string =>
  fee === null
    ? 'Asked once: this browser may send your orders. It can’t take your money out.'
    : `Asked once: this browser may send your orders, for a fee of ${fee} each. It can’t take your money out.`;
/**
 * Both at once, for whoever allowed nothing yet: one press, and the exchange wants each signed by itself. `asks`: a wallet they brought asks them about
 * each. The one made with their account signs both on that press, so somebody who only ever gave an address isn't told of signatures they never see.
 * `order`: it stands under an order they are about to review. There one sentence says what it allows and what it can't do, with the most the
 * fee can be. The review after it says this order's own. Two percentages in one text stopped seven of ten new people.
 */
export const bothFirst = (up: Pick<VenueUp, 'builder'> | null, asks: boolean, order = false): Refusal => ({
  refused: TRADING_FIRST.refused,
  words: order
    ? `${orderFirst(feeAgreedTo(up))}${feeAgreedTo(up) === null ? ` ${feeWords(up)}` : ''}${asks ? ' Your wallet asks you twice.' : ''}`
    : `Two things to allow, only this once. First, this browser may send your orders. It can never withdraw. Then our fee: ${feeWords(up)}${asks ? ' Your wallet asks you about each.' : ''}`,
  allow: 'trading and fee',
});

/** A stop or a target that was moved by placing a new one, and whose old one didn't go. Something did go out. */
export const MOVE_UNFINISHED = 'next.move_unfinished';

/** Whether what trades there is a coin itself: every future of the exchange has "-PERP" at the end of its name. */
export const tradesCoins = (market: string): boolean => !market.endsWith('-PERP');

/** Said of an entry on the far side of the price: it can't wait there. Null when it can, or when it is the price itself. */
export function passedWords(side: 'long' | 'short', entry: string, now: string): string | null {
  const [asked, at] = [dec(entry), dec(now)];
  if (asked === null || at === null || (side === 'long' ? asked <= at : asked >= at)) return null;
  return `${shown(entry)} is ${side === 'long' ? 'above' : 'below'} the price, so this ${side === 'long' ? 'buys' : 'sells'} at once, at about ${shown(now)}. It doesn’t wait for ${shown(entry)}.`;
}

/** A moment as a service writes it down. Nobody reads "2026-12-25T00:00:00.000Z". */
const WRITTEN = /\b\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)/g;
/** Our own exchange signs its files with this name, so that whoever gets one can tell. In a sentence it is the exchange. */
const INTAFACED_PRACTICE = /\bINTAFACED\s+practice\b/gi;
const OF_PRACTICE_MONEY = /\bof\s+practice\s+money\b/gi;
const PRACTICE_ACCOUNT = /\bpractice\s+account\b/gi;
const PRACTICE_MONEY = /\bpractice\s+money\b/gi;
const PRACTICE_VENUE = /\bpractice\s+(?:exchange|venue)\b/gi;
const PRACTICE_NETWORK = /\bpractice\s+network\b/gi;
const IN_PRACTICE_MODE = /\bin\s+practice\s+mode\b/gi;
const PRACTICE_MODE = /\bpractice\s+mode\b/gi;
const ITS_NAME = /\b(?:the\s+)?practice\b/gi;
/** Raw dotted service code (e.g. `trade.venue_down`) that has no human sentence yet. */
const RAW_CODE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/i;
/** The same in brackets behind a sentence: "That is already your handle [identity.handle_unchanged]". */
const CODE_BEHIND = /\s*\[[a-z][a-z0-9_]*(?:\.[a-z0-9_]+)+\]/gi;

/** Scrubs raw ISO-8601 timestamps and practice-venue wording from service refusal text without breaking real words. */
export function scrubWords(words: string): string {
  return words
    .trim()
    .replace(WRITTEN, (at) => clock(at))
    .replace(INTAFACED_PRACTICE, 'INTAFACED')
    .replace(OF_PRACTICE_MONEY, '')
    .replace(PRACTICE_ACCOUNT, 'trading account')
    .replace(PRACTICE_MONEY, 'money')
    .replace(PRACTICE_VENUE, 'exchange')
    .replace(PRACTICE_NETWORK, 'network')
    .replace(IN_PRACTICE_MODE, 'here')
    .replace(PRACTICE_MODE, 'this account')
    .replace(ITS_NAME, 'the exchange')
    .replace(CODE_BEHIND, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+([.,!?;:])/g, '$1')
    .trim();
}

export const said = (words: string, fallback = 'Nothing was sent.'): string => {
  const trimmed = words.trim();
  if (trimmed && RAW_CODE.test(trimmed)) return refusalCopy(trimmed).body;
  const text = scrubWords(words);
  if (!text) return fallback;
  const first = text[0]!.toUpperCase() + text.slice(1);
  return /[.!?]$/.test(first) ? first : `${first}.`;
};

/** The practice exchange hears no prices for a moment: nothing is wrong with the market itself. */
export const waitsForPrices = (coin: string): string => `Waiting for fresh ${coin} prices.`;

export const EXCHANGE_AWAY = "The exchange can't be reached right now.";

const LOCKED = 'This opens more than is allowed right now. You can still close, cancel and take money out. Nothing was sent.';
const OWN_WORDS: Readonly<Record<string, string>> = {
  // Theirs says what the lock on real money lacks, which is for us (packages/real-money-lock).
  'trade.venue.real_money_locked': LOCKED,
  real_money_locked: LOCKED,
  'trade.email_proof_required': 'Confirm your email address first. Nothing was sent.',
  'trade.venue_session_needed': 'Allow trading in this tab first. Nothing was sent.',
  'trade.venue_session_key_gone': 'Trading is no longer allowed in this tab. Allow it again. Nothing was sent.',
  // Theirs asks for a field that only a program can send.
  'trade.venue_stop_left_open':
    'This would leave your position with less stop than it has now. Set the new stop first, or take the stop off where the position stands. Nothing was sent.',
  // Theirs names an order by its id.
  'trade.venue_whole_close_taken':
    'What rests already closes all of this position, so this order can’t go next to it. Nothing was sent. Review it again.',
  'idempotency.conflict': 'This order was already sent with other terms. Review it again.',
  'trade.trading_done': 'You are done for now, so nothing new opens. Nothing was sent.',
  'trade.daily_loss_unreadable': 'Today’s loss can’t be read right now, so your own limit holds. Nothing was sent.',
  'trade.cool_down_active': 'Your own pause after a loss still runs. Nothing was sent.',
};

/** Our own words for a refusal, by its code. The limit for a day also says when that day is over, on the person's own clock. */
function ownWords(code: string | null | undefined): string | undefined {
  if (code !== 'trade.daily_loss_limit_reached') return OWN_WORDS[code ?? ''];
  const now = Date.now();
  return `You reached your own loss limit for today. New trades open again ${moment(nextDay(now), now)}. Nothing was sent.`;
}

/** A refusal of our own services, in the words they gave. What an exchange that didn't answer left behind is for us, never for a person. */
export function refusedAs(answer: Extract<ApiResult<unknown>, { ok: false }>): Refusal {
  const isAway = answer.code === 'trade.venue.venue_down' && !isVenueBusyWords(answer.message);
  const words = isAway ? EXCHANGE_AWAY : (ownWords(answer.code) ?? said(answer.message));
  return { refused: answer.code ?? `next.${answer.reason}`, words, ...unheard(answer) };
}

/** What stopped an action before the exchange took it. Null when it may have gone out, or did. */
export function notSent(result: ActionResult): Refusal | null {
  switch (result.kind) {
    case 'outcome':
      return result.outcome.accepted
        ? null
        : { refused: result.outcome.refusal.code, words: ownWords(result.outcome.refusal.code) ?? said(result.outcome.refusal.detail) };
    case 'refused':
      return { refused: result.code ?? 'next.refused', words: ownWords(result.code) ?? said(result.message) };
    case 'rejected':
      return { refused: 'next.wallet_rejected', words: 'Rejected in your wallet. Nothing was sent.' };
    case 'waiting':
      return { refused: 'next.wallet_waiting', words: 'Another request is still open in your wallet. Nothing was sent.' };
    case 'wallet_failed':
      return { refused: 'next.wallet_failed', words: said(result.message) };
    case 'unknown':
      return null;
  }
}

const ENDED_BY: Record<VenueEndReason, string> = {
  position_closed: 'its trade was closed',
  linked: 'the other exit filled first',
  sibling_filled: 'the other exit filled first',
  entry_ended: 'its entry ended before it filled',
  scheduled_cancel: 'its time was up',
  self_trade: 'it would have met an order of your own',
  margin: 'there wasn’t enough free money for it',
  reduce_only: 'there was nothing left to close',
  liquidated: 'a position was liquidated',
  delisted: 'the exchange took this market away',
  open_interest_cap: 'this market was full',
  no_liquidity: 'nobody traded at that price',
  post_only: 'it would have filled at once',
  price_step: 'the exchange doesn’t take that price',
  trigger_price: 'the exchange doesn’t take that price',
  below_minimum: 'it was smaller than the exchange takes',
  spot_balance: 'there wasn’t enough in your trading place',
  far_from_oracle: 'its price was too far away',
  position_limit: 'it was larger than this market allows',
};
/** Why the exchange ended an order. Null: it gave no reason that these words know. */
export const endedBy = (reason: string): string | null => (Object.hasOwn(ENDED_BY, reason) ? ENDED_BY[reason as VenueEndReason] : null);

/** Something of a wallet is on its way and stays there. What this page called sent keeps its place on it, so it is loaded anew first. */
export const getsFree = (isOurs: boolean): string =>
  isOurs
    ? 'If it still isn’t there after five minutes, load this page again and send anything else from that wallet: that takes its place.'
    : 'If it never gets there, cancel it in your wallet.';
