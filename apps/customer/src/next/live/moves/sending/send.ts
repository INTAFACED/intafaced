/**
 * The one road money takes between trading and the wallet, and out to somebody. A person sees it once (`review`), confirms once (`send`), and it goes out
 * once: what they confirmed is written down under a key of its own before anything leaves, everything later happens under that same key,
 * and an answer that got lost is looked up and never sent again. Right before it leaves, the exchange is asked once more: what costs
 * more or can no longer leave is stopped, and the person looks again.
 */
import { BANK_OWN_MOVES_TO_WALLET } from '@intafaced/contracts/bank-own-moves-2-procedures';
import { BANK_OWN_MOVES_LIST, BANK_OWN_MOVES_MESSAGE } from '@intafaced/contracts/bank-own-moves-procedures';
import { coinName } from '@intafaced/contracts/coin-name';
import type { VenueCircleRoute, VenueDeposit, VenueListedWithdrawal } from '@intafaced/contracts/protocol-venue-account';
import { VENUE_ACTION_SETTLE } from '@intafaced/contracts/trade-venue-action-procedures';
import type { VenuePosition, VenueWithdrawalAsset } from '@intafaced/contracts/trade-venue-door';
import { withDepositAccount } from '@intafaced/venue-contracts';
import { add, compare, dec, str, sub, sumOf, times, ZERO, type Scaled } from '../../../../data/decimal';
import type { confirmWithStepUp } from '../../../../features/account/plain';
import { defaultWay, withdrawWays, WAY_CHANGED } from '../../../../features/money/move/move-flow';
import {
  checkDeposit,
  circleCallFee,
  estimateCallFee,
  gasToken,
  readWalletFunds,
  type DepositStop,
} from '../../../../features/protocol/embedded-wallet/venue-deposit';
import type { Asked, Fate } from '../../../../features/protocol/embedded-wallet/what-became';
import { signingGate, type SigningGate } from '../../../../features/protocol/wallet/signing-gate';
import {
  createProtocolApi,
  depositCoin,
  doorIn,
  toTokenUnits,
  type createVenueAccountApi,
  type DoorIn,
  type SignRequest,
  type SignResult,
  type VenueWithdrawalTerms,
} from '../../../../features/protocol/plain';
import {
  createVenueActions,
  noOrders,
  type Acting,
  type ActionResult,
  type VenueApi,
  type VenueUp,
} from '../../../../features/trade/plain';
import { PREPARE_UNREAD } from '../../../../features/trade/venue/send-action';
import { accountStanding } from '../../../../shared/account-stands';
import { wentNowhere, type ApiClient, type ApiResult } from '../../../../shared/api';
import { clockTime } from '../../../../shared/time';
import type { Dec, Refused } from '../../../plug';
import type { MoneyDraft, MoneyGiven, MoneyOutcome, MoneyPreview, MoneyReviewed, Must, Place, Reply } from '../../../plug/money';
import type { Behind } from '../../../plug/spend';
import { noAnswer, passes, refusedAs, said as cleanWords, shown, type Refusal } from '../../orders/words';
import { alone as inTurn, type Locks } from './alone';
import { FROZEN, FROZEN_SPENDING } from './frozen';
import type { HandsIn } from './by-us';
import { ceilingOf, inWei, raising, roughUp } from './raise';
import { begun, BookUnread, ofAccount, open, WALLET_MS, type Book, type Entry } from './book';
import {
  AGAIN,
  callOf,
  moveIdOf,
  mustOf,
  ownCoin,
  purseFor,
  readTo,
  short,
  undone,
  type Known,
  type Nobodys,
  type Purse,
  type ToSomebody,
} from './person';
import {
  about,
  costOf,
  fromSpending,
  keeperOf,
  many,
  nameOf,
  notHere,
  outToSpending,
  previewOf,
  stays,
  stopped,
  toSpending,
  wayIn,
  wayOut,
  whyLess,
  READING,
  wayTo,
  type InFacts,
  type OutFacts,
  type PayFacts,
  type TillFacts,
} from './ways';

/** The figures of a review hold for a minute. After that the person looks again. */
const REVIEW_MS = 60_000;
const LOOK_MS = 4_000;
/** So often our service is asked what became of a payment that the network doesn't show. */
const ASK_MS = 12_000;
const OLD_MS = 3_600_000;
/** After this long a deposit that nobody has seen holds back nothing any more. The person is asked before the same goes out again. */
const UNSEEN_MS = 60 * 60_000;
/** A payment out of Spending that the bank doesn't list after this long never reached it. */
const NEVER_MS = 2 * 60_000;
/** For this long the same amount is asked about: somebody who came back to the page may think that the first one never went out. */
const AGAIN_MS = 15 * 60_000;

export type Node = (method: string, params: unknown[]) => Promise<unknown>;
/** `lost`: the wallet had it and never said whether it went out. `words`: what the person has to know before they press again. */
export type Paid =
  | { is: 'sent'; hash: string }
  | { is: 'lost'; words?: string; /** More was asked for one that waits, and for this reason nobody offered it. */ unraised?: string }
  /** `at`: when exactly the same one went out before. */
  | { is: 'no'; refused: string; words: string; at?: number };
/** What the wallet is asked to send, and on which network. */
export type Call = ReturnType<typeof callOf> & { readonly chainId: number };
/**
 * `urgent`: it takes the place of whatever has that number, and waits for nothing. `ceiling`: the network may take so much for it and no more, in its smallest
 * unit as 0x…; only the wallet we made can hold that. `raise`: this very one waits, and more is offered for it.
 */
type How = { readonly urgent?: true; readonly ceiling?: string; readonly raise?: true };
export type Pay = (call: Call, owner: string, count: number, how?: How) => Promise<Paid>;
/** The number that the wallet's next payment takes, or with `urgent` the first one that no block has. Null: nobody can say. It doesn't tell whether something waits. */
export type Next = (owner: string, chainId: number, how?: { readonly urgent?: true }) => Promise<number | null>;
/** Whether something of the wallet can still go in beside what takes that number, or beside something that takes none. Null: nobody can say. */
export type Waits = (owner: string, chainId: number, taking: number | null) => Promise<boolean | null>;
/** What became of one that was given a number, for the wallet that we made and for one that they brought. */
export type Became = (call: Pick<Call, 'chainId' | 'to' | 'value' | 'data'>, owner: string, asked: Asked) => Promise<Fate>;
/** The same of one that somebody else sent, by its hash alone. */
export type Landed = (owner: string, chainId: number, hash: string) => Promise<Fate>;
/** Whether that one is in a block that nothing takes back any more. False also where nobody can say. */
export type Stays = (owner: string, chainId: number, hash: string) => Promise<boolean>;
/** A payment out of the wallet, as a list of that network tells it. */
export interface Passed {
  readonly hash: string;
  readonly to: string;
  readonly token: string | null;
  readonly units: bigint;
  readonly at: number;
}
export interface Why {
  readonly why: string;
}
/** A payment that Spending has seen come in. `available`: it can be spent. */
export interface Credit {
  readonly txHash: string;
  readonly status: 'pending' | 'available';
}

type Coin = { readonly chainId: number; readonly token: string | null };
export interface SendingDeps {
  readonly payday?: import('../../../plug/payday.ts').PaydayGuard;
  readonly api: () => ApiClient;
  readonly acting: () => Acting;
  readonly status: () => VenueUp | null;
  readonly summary: VenueApi['accountSummary'];
  readonly positions: VenueApi['positions'];
  readonly account: () => Pick<ReturnType<typeof createVenueAccountApi>, 'status' | 'withdrawalTerms' | 'withdrawals' | 'deposits'>;
  /** Our service says whether this wallet may move money now: its connection, and the checks every deposit and withdrawal has to pass. */
  readonly allowed: (owner: string, action: 'withdraw' | 'deposit') => Promise<ApiResult<unknown>>;
  readonly confirm: typeof confirmWithStepUp;
  /** Who answers for a network, for the wallet that is open here. Null: nobody can. */
  readonly node: (owner: string, chainId: number) => Node | null;
  /** Whether that wallet says itself that it is on another network. Only then does it help to switch it. */
  readonly elsewhere: (owner: string, chainId: number) => boolean;
  /** Has the wallet sign and send a deposit under the number the network expects next. */
  readonly pay: Pay;
  /** Whether that wallet would send on another network than the one its money lies on. Then a payment goes by our service or not at all. */
  readonly onlyByUs?: (owner: string, chainId: number) => boolean;
  /** Dollars out of the wallet can go without the network's own coin: signed once, and handed in by our service. */
  readonly byUs?: {
    readonly takes: (owner: string, coin: Coin) => Promise<boolean>;
    /** Loaded when somebody pays, or for one that is on its way. Null: it couldn't be, so nobody was asked to sign anything. */
    readonly load: () => Promise<HandsIn | null>;
  };
  /** Has the wallet sign something for a network. Money over Circle needs that before it can go. */
  readonly sign?: (request: SignRequest, chainId: number, owner: string, left?: AbortSignal) => Promise<SignResult>;
  /** Hands the work of one press what ends it once they go back. Left out: nothing does. */
  readonly press?: <T>(work: (left: AbortSignal | undefined) => Promise<T>) => Promise<T>;
  readonly next: Next;
  readonly became: Became;
  readonly landed: Landed;
  readonly stays: Stays;
  /** Whether it is the wallet we made for them. One they brought is asked for the plain payment and nothing else. */
  readonly ours: (owner: string) => boolean;
  readonly hides: (chainId: number) => boolean;
  /** The coins in the wallet whose contract is known for sure, on every network it is used on. */
  readonly purses: (owner: string) => Promise<readonly Purse[] | Refusal>;
  readonly known: () => Promise<Known>;
  /** Whether a contract stands at an address. Null: nobody here can say. */
  readonly contract: (chainId: number, address: string) => Promise<boolean | null>;
  /** The addresses nobody has a key for. Null: that list couldn't be loaded, and our service still refuses what it hands in. */
  readonly nobodys?: () => Promise<Nobodys | null>;
  /** Whether this person is verified as far as sending out of trading asks. Null: that couldn't be read. */
  readonly verified: () => Promise<boolean | null>;
  /** Whether they froze their account, asked anew. Null: nobody can say, and the wallet we made asks once more before it signs. */
  readonly frozen: () => Promise<boolean | null>;
  /** Why this may not leave their wallet: they stopped payments, or it is more than their limit lets go now. Null: nothing speaks against it, or nobody can
   * say, and the wallet we made asks once more before it signs. `to spending`: it stays theirs, so no limit counts it, and it waits while payments are stopped. */
  readonly limit: (
    of: 'trading' | 'to spending' | { readonly chainId: number; readonly token: string | null },
    much: Dec,
  ) => Promise<string | null>;
  /** Whether what goes to this address stays their own, so that no limit counts it: their protected account, a day after they were told. False also when nobody can say. */
  readonly staysTheirs: (chainId: number, address: string) => Promise<boolean>;
  /** What left this wallet on a network. Null: nobody here lists that network. */
  readonly passed: (owner: string, chainId: number) => Promise<readonly Passed[] | null>;
  /** What Spending says this second, less what these moves have taken out of it without an answer. */
  readonly till: (rows: readonly Entry[]) => Promise<TillFacts | Refusal>;
  /** What came into Spending. Null: it can't say so now. */
  readonly credits: () => Promise<readonly Credit[] | null>;
  /** What a screen shows before anybody presses: what is known this moment, or why it isn't. */
  readonly glance: {
    readonly out: () => OutFacts | Why;
    /** What the open trades feel when so much leaves trading. Null: nobody can tell yet. */
    readonly feels?: (out: Dec) => Behind | null;
    readonly in: () => InFacts | Why;
    readonly till: () => TillFacts | Why;
    readonly purses: () => readonly Purse[] | Why;
    /** What lies in the wallet under a dollar's name and isn't one that the exchange takes. */
    readonly others: () => readonly { readonly asset: string; readonly amount: Dec }[];
    readonly verified: () => boolean | null;
    readonly frozen: () => boolean | null;
    /** The same list, once it is here. */
    readonly nobodys?: () => Nobodys | null;
    /** Whether our service would hand in this coin of that wallet. Left out: it hands in nothing. */
    readonly byUs?: (owner: string, coin: Coin) => boolean;
    /** What the network takes now for its own coin out of that wallet. Undefined: still being read. Null: it doesn't say. */
    readonly ownFee?: (owner: string, chainId: number, to: string) => Dec | null | undefined;
    readonly places: () => readonly Place[] | null;
    /** What a coin is worth now. Null: nobody says. */
    readonly price: (coin: string) => Dec | null;
  };
  /** Something of ours may have changed the account: what is on the screen is read again. */
  readonly moved: () => void;
  /** Which move a press in this page is carrying through right now. */
  readonly works?: (id: string | null) => void;
  readonly book: (owner: string) => Book;
  readonly locks?: Locks;
  /** What tells this page from every other: two tabs that review in the same moment never name two moves the same. */
  readonly page?: string;
  readonly now?: () => number;
  readonly pause?: (ms: number) => Promise<void>;
}

type Gas = NonNullable<Entry['gas']>;
interface Terms {
  readonly version: string;
  readonly message: string;
}
interface Made {
  readonly entry: Entry;
  /** How far every move had come when these figures were read: one that came or left since makes them old. */
  readonly before: ReadonlyMap<string, string>;
  /** The text this person has to agree to before they send to somebody. Null: they did, or it isn't asked for. */
  readonly terms: Terms | null;
  sending?: Promise<MoneyOutcome>;
}

const no = (refused: string, words: string): Refusal => ({ refused, words });
/** Nobody refused it: something couldn't be read, so the same is worth asking again. */
const unread = (words: string): Refusal => ({ refused: 'next.unread', words, passes: true });
const refusal = ({ refused: code, words }: Refusal): MoneyOutcome => ({ result: 'refused', code, words });
/** This road has a book of its own. An order never takes it. */
const NOT_AN_ORDER = noOrders('Orders can’t be sent from here. Nothing was sent.');
const LEFT = no('next.left', 'You went back before your wallet answered. Nothing was sent.');
const NO_WALLET = no('next.no_wallet', 'Open your wallet first to sign. Nothing was sent.');
const NO_MEMORY = no('next.no_memory', 'This browser can’t save a record of transfers, so one could go out twice. Nothing was sent.');
const BUSY = no('next.busy', 'Already being sent in another tab. Check there first.');
const NOT_HERE = no('next.not_here', 'This transfer needs nothing from you.');
const PLAY = no('next.practice', 'This isn’t real money. It can’t leave INTAFACED, and real money can’t come in here.');
const UNREAD = unread('Still reading the exchange. Try again in a moment.');
const HELD = no('next.held', 'The same transfer is still unconfirmed. It can’t be sent again until its status is known.');
const NO_TILL = no(
  'next.no_route',
  'The exchange can’t send to Spending right now. Withdraw to your wallet first, then move it to Spending.',
);
const NOT_ALL = no('next.changed', 'Your Spending balance is lower than that now. Nothing was sent. Review it again.');
const NO_DOOR = no('next.no_route', 'The exchange isn’t accepting wallet deposits right now.');
const WALLET_UNREAD = unread('Your wallet couldn’t be read. Nothing was sent. Try again in a moment.');
const NO_LIMIT = unread('The exchange isn’t reporting how much you can withdraw, so withdrawals are unavailable right now.');
export const UNVERIFIED = no('next.unverified', 'Until your identity is verified, you can withdraw only to your own wallet.');
const NO_GAS_PRICE = no('next.fee_unknown', 'Network fee unavailable right now. Nothing was sent. Try again in a moment.');
export const UNANSWERED = 'No response yet. We are checking with the exchange and won’t send it again.';
/** Said of a wallet that we made, and only on what our service answered. */
const NEVER_LEFT = 'It was never sent. The money is in your wallet.';
const REPLACED = 'Replaced by another transaction from your wallet, so it can’t go through any more. Send it again if you still want it.';
const TURNED_DOWN = 'Failed on the network. The money is in your wallet. Only the network fee was spent.';
const UNSEEN =
  'Not found on the network. If your wallet still shows it as pending, it can still go through. Cancel it there before you send it again.';
const NOBODY_KNOWS = 'Its outcome is unknown. Check your wallet’s balance before you send it again.';
const WENT_ONCE = 'You sent it twice, and only the later one went out.';
const SLOW =
  'Not confirmed yet, and it can still go through. Anything else you send from this wallet replaces it: only one of the two can go through.';
const BEHIND =
  'Not confirmed yet. It waits for an earlier transaction from this wallet and can still go through after it, so don’t send it again.';
const frozenIn = ({ from }: MoneyDraft): Refusal => no('next.frozen', from === 'spending' ? FROZEN_SPENDING : FROZEN);
const LOOK_AGAIN = 'Nothing was sent. Review it again.';
const ELSE = `You switched accounts. ${LOOK_AGAIN}`;
const NO_ACCOUNT = unread('The receiving account couldn’t be read. Nothing was sent. Try again in a moment.');

/** What an answer of our own services says to a person: their code in front of the sentence is for us. */
const said = (answer: Parameters<typeof refusedAs>[0]): Refusal =>
  refusedAs({ ...answer, message: answer.message.replace(/^[a-z_]+\.[a-z_.]+:\s*/, '') });
const isRefusal = (one: object): one is Refusal => 'refused' in one;
const same = (a: Dec, b: Dec): boolean => compare(dec(a) ?? ZERO, dec(b) ?? ZERO) === 0;
const low = (one: string) => one.toLowerCase();
/** Whether a move still waits for the person, went out (also when it came back since), or never left. */
const stage = (one: Entry) => (one.is === 'confirm' || one.is === 'sign' ? 'waits' : one.is === 'over' && !one.back ? 'nothing' : 'out');
const sentence = (words: string): string => cleanWords(words, 'Rejected by the exchange.');
const ago = (ms: number): string => (ms < 90_000 ? 'a minute ago' : `${Math.round(ms / 60_000)} minutes ago`);
const later = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
/** A network's fee as a person reads it. */
export const roughly = (value: Dec): string => shown(roughUp(dec(value) ?? ZERO));
/** What a network counts in its smallest pieces. */
const ofUnits = (units: bigint, decimals: number): Scaled => units * 10n ** BigInt(18 - decimals);
const elsewhereNow = (network: string): Refusal =>
  no('next.other_network', `Your wallet is on another network. Switch it to ${network} first. Nothing was sent.`);
/** Why our service lets this person send nothing. */
const GATES: Readonly<Record<Extract<SigningGate, { kind: 'refused' }>['key'], Refusal>> = {
  permitRefused_region: no('next.region', 'Sending isn’t available in your region. Nothing was sent.'),
  permitRefused_representation_unset: no('next.terms_unset', 'The terms for sending aren’t published, so nothing can be sent.'),
  permitRefused_representation_unavailable: no(
    'next.terms_unread',
    'We couldn’t check whether you accepted the terms for sending. Nothing was sent. Try again in a moment.',
  ),
};
const STOPS: Readonly<Record<DepositStop['kind'], string>> = {
  amount: 'This amount can’t be sent. Nothing was sent.',
  below_minimum: 'Below the exchange’s minimum deposit. Nothing was sent.',
  balance_unknown: 'Your wallet couldn’t be read. Nothing was sent. Try again in a moment.',
  not_enough: 'Not enough in your wallet. Nothing was sent.',
  no_gas: 'Your wallet has nothing to pay the network fee. Nothing was sent.',
  gas_short: 'Your wallet has too little to pay the network fee. Nothing was sent.',
};
/** When this page was opened, to a thousandth. */
const PAGE = Math.round(performance.timeOrigin * 1000).toString(36);
const frozen = <T>(value: T): T => {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
};

// ---------------------------------------------------------------- what is known

type Move = Extract<MoneyDraft, { do: 'move' }>;
type Listed = Pick<
  VenueListedWithdrawal,
  'nonce' | 'amount' | 'destination' | 'status' | 'fee' | 'unanswered' | 'askedAt' | 'arrivedAt' | 'txHash'
>;
/** Out of trading and not on into Spending: only the exchange's list says when it is there. */
const toWallet = (one: Pick<Entry, 'kind' | 'into'>): boolean => one.kind === 'withdraw' && one.into === null;
/** Money that came out of Spending is on the way that began there, also after it went on from the wallet. */
const began = (one: Pick<Entry, 'kind' | 'onward'>): Entry['kind'] => (one.onward ? 'payout' : one.kind);
/** Where it goes: to somebody, into Spending, or null for the person's other place. */
const goal = (one: Pick<Entry, 'to' | 'into'>): string | null => one.to ?? one.into;
type Goes = Pick<Entry, 'kind' | 'onward' | 'to' | 'into' | 'amount' | 'signed'>;
const sameWay = (one: Entry, as: Goes): boolean =>
  began(one) === began(as) && one.onward === as.onward && goal(one) === goal(as) && same(one.amount, as.amount);
/** Withdrawals that our service sent and nobody answered for, and that this browser never wrote down: another device did them. */
const strangers = (rows: readonly Entry[], list: readonly Listed[]): Listed[] =>
  list.filter((one) => one.unanswered && !rows.some((row) => row.nonce === one.nonce));
/** What has no answer yet counts as gone. */
export function gone(
  from: 'trading' | 'spending' | { readonly chainId: number; readonly token: string | null },
  rows: readonly Entry[],
  list: readonly Listed[],
  now: number,
): Scaled {
  const own = rows.filter((one) =>
    from === 'trading' || from === 'spending'
      ? one.kind === (from === 'trading' ? 'withdraw' : 'payout') && open(one)
      : // a wallet still shows what it sent until the network has it
        one.kind !== 'payout' &&
        one.door?.chainId === from.chainId &&
        one.door.token === (from.token && low(from.token)) &&
        (open(one) || (one.is === 'left' && one.endedAt === null && (one.kind === 'deposit' || one.passed === null))) &&
        now - (one.sentAt ?? one.at) < UNSEEN_MS,
  );
  const others = from === 'trading' ? strangers(rows, list) : [];
  return [
    ...own.map((one) => dec(one.amount) ?? ZERO),
    ...others.map((one) => add(dec(one.amount) ?? ZERO, one.fee.known ? (dec(one.fee.value) ?? ZERO) : ZERO)),
  ].reduce(add, ZERO);
}
/** The open trades as the exchange lists them. Null: they couldn't be read. */
type Trades = readonly Pick<VenuePosition, 'marginMode' | 'size'>[] | null;
/** An isolated trade keeps its own margin, so what leaves the account doesn't move its forced close. What isn't known counts as shared. */
const shares = (trades: Trades): boolean =>
  trades === null || trades.some((one) => one.marginMode !== 'isolated' && dec(one.size) !== ZERO);
export function outFacts(
  summary: Extract<Awaited<ReturnType<VenueApi['accountSummary']>>, { ok: true }>['data']['value'],
  terms: VenueWithdrawalTerms,
  { waits, exchange, hides, trades }: { waits: Scaled; exchange: string; hides: (chainId: number) => boolean; trades: Trades },
): OutFacts | null {
  const may = dec(summary.withdrawable);
  if (may === null) return null;
  const ways = withdrawWays(terms);
  const way = defaultWay(ways, hides);
  return {
    coin: coinName(summary.asset),
    exchange,
    may: sub(may, waits),
    ...whyLess(summary.heldBack),
    way,
    ways,
    first: way.id === ways[0]!.id,
    hidden: way.chainId !== null && hides(way.chainId),
    held: (dec(summary.usedMargin) ?? ZERO) > ZERO && shares(trades),
  };
}
/** What a coin in the wallet can pay, or why that isn't known. */
export function payFacts(
  purses: readonly Purse[],
  purse: Purse,
  rows: readonly Entry[],
  keeps: Scaled | null,
  now: number,
): PayFacts | null {
  const gas = ownCoin(purses, purse.chainId);
  if (purse.has === null || !gas || gas.has === null) return null;
  return {
    ...purse,
    first: purse.chainId === purses[0]?.chainId,
    may: sub(purse.has, gone(purse, rows, [], now)),
    keeps: purse.token === null ? keeps : null,
    gas: { coin: gas.coin, has: gas.has },
  };
}
export function networkOf({ chainId, network }: Pick<DoorIn, 'chainId' | 'network'>): string {
  return nameOf(chainId, network ?? null) ?? `network ${chainId}`;
}

export function createSending(deps: SendingDeps) {
  const { api, acting, status, account, glance, moved, book, node, now = Date.now, page = PAGE, pause = later } = deps;
  const locks = deps.locks ?? navigator.locks;
  const made = new WeakMap<MoneyReviewed, Made>();
  /** Of what was pressed, in its review or on its own page, and may still be gone back from. One that is halfway goes on by itself, and only its own cancel ends it. */
  const lefts = new Map<string, AbortSignal>();
  const press: NonNullable<SendingDeps['press']> = deps.press ?? ((work) => work(undefined));
  const leftOf = (one: Entry): AbortSignal | undefined => (one.passed === null ? lefts.get(one.id) : undefined);
  const lastSeen = new Map<string, MoneyPreview>();
  /** What this page handed to the exchange or the wallet. From then on nobody may say that nothing left, also when it can't be written down. */
  const handed = new Set<string>();
  const dearer = raising({ node, next: deps.next, pay: deps.pay, ours: deps.ours, now });
  let reviews = 0;

  const alone = <T>(owner: string, work: () => Promise<T>, waits: boolean) => inTurn(locks, owner, work, waits);
  const exchange = () => keeperOf(status()) ?? 'The exchange';
  /** Nobody reads this wallet on that network. Only a wallet that is on another one is asked to switch: any other just didn't answer. */
  const silent = (owner: string, chainId: number, network: string): Refusal =>
    deps.elsewhere(owner, chainId) ? elsewhereNow(network) : WALLET_UNREAD;

  // ---------------------------------------------------------------- the preview

  function preview(draft: MoneyDraft): MoneyPreview {
    const elsewhere = notHere(draft);
    if (elsewhere) return elsewhere;
    if (glance.frozen() && draft.from !== 'trading') return stopped('account', frozenIn(draft).words);
    if (draft.do === 'send') return previewTo(draft);
    if (stays(status()) && (draft.from === 'trading' || draft.to === 'trading')) return stopped('account', PLAY.words);
    if (draft.from === 'spending' || draft.to === 'spending') return previewSpending(draft);
    const out = draft.from === 'trading' ? glance.out() : null;
    const into = out === null ? glance.in() : null;
    if (out)
      return 'why' in out
        ? stopped('account', out.why)
        : previewOf(draft, wayOut(out), { places: glance.places(), held: out.held, feels: glance.feels });
    return 'why' in into! ? stopped('account', into.why) : previewOf(draft, wayIn(into!), { places: glance.places() });
  }

  /** Without the list of what may already be on its way, nobody knows how much can leave. */
  function walletRows(owner: string | null | undefined): readonly Entry[] | Refusal {
    if (!owner) return NO_WALLET;
    try {
      return book(owner).read() ?? NO_MEMORY;
    } catch (error) {
      if (memoryFails(error)) return NO_MEMORY;
      throw error;
    }
  }

  function previewSpending(draft: Move): MoneyPreview {
    const rows = draft.from === 'wallet' ? walletRows(acting().owner) : [];
    if (isRefusal(rows)) return stopped('account', rows.words);
    const till = glance.till();
    if ('why' in till) return stopped('account', till.why);
    if (draft.from === 'trading') {
      const out = glance.out();
      if ('why' in out) return stopped('account', out.why);
      const way = outToSpending(out, till);
      return way
        ? previewOf(draft, way, { places: glance.places(), held: out.held, feels: glance.feels })
        : stopped('account', NO_TILL.words);
    }
    if (draft.from === 'wallet') {
      const purses = glance.purses();
      if ('why' in purses) return stopped('account', purses.why);
      const { owner } = acting();
      const byUs = !!owner && !deps.ours(owner) && glance.byUs?.(owner, till.door) === true;
      const known = fillFacts(purses, till, rows);
      const facts = known && { ...known, byUs };
      return facts ? previewOf(draft, toSpending(facts, till), { places: glance.places() }) : stopped('account', WALLET_UNREAD.words);
    }
    const onward = draft.to === 'trading' ? glance.in() : null;
    if (onward && 'why' in onward) return stopped('account', onward.why);
    return previewOf(draft, fromSpending(till, onward), { places: glance.places() });
  }
  /** What the wallet can pay into Spending: only the very dollars that Spending takes. */
  function fillFacts(purses: readonly Purse[], { door }: TillFacts, rows: readonly Entry[]): PayFacts | null {
    const purse = purses.find((one) => one.chainId === door.chainId && one.token !== null && low(one.token) === door.token);
    return purse ? payFacts(purses, purse, rows, null, now()) : null;
  }

  /** What is wrong with the address stands beside what is wrong with the amount: neither hides the other. */
  function previewTo(draft: ToSomebody): MoneyPreview {
    const to = readTo(draft.to, acting().owner, glance.nobodys?.());
    const view = draft.from === 'trading' ? outTo(draft) : payTo(draft, 'address' in to ? to.address : acting().owner);
    return 'words' in to ? { ...view, problems: [{ field: 'to', words: to.words, weight: 'stops' }, ...view.problems] } : view;
  }
  function outTo(draft: ToSomebody): MoneyPreview {
    if (stays(status())) return stopped('account', PLAY.words);
    if (glance.verified() === false) return stopped('account', UNVERIFIED.words);
    const out = glance.out();
    return 'why' in out
      ? stopped('account', out.why)
      : previewOf(draft, wayOut(out, true), { places: glance.places(), held: out.held, feels: glance.feels });
  }
  function payTo(draft: ToSomebody, to: string | null): MoneyPreview {
    const purses = glance.purses();
    if ('why' in purses) return stopped('account', purses.why);
    const purse = purseFor(purses, draft.asset, draft.amount, draft.network);
    if (!purse) return stopped('asset', noPurse(purses, draft.asset));
    const rows = walletRows(acting().owner);
    if (isRefusal(rows)) return stopped('account', rows.words);
    const { owner } = acting();
    const byUs = owner !== null && glance.byUs?.(owner, purse) === true;
    // Of the network's own coin the fee comes off the amount, so it is said here already. The review asks again, for this very payment.
    const takes = owner !== null && !byUs && purse.token === null ? glance.ownFee?.(owner, purse.chainId, to ?? owner) : null;
    if (glance.ownFee && owner !== null && !byUs && purse.token === null && takes == null)
      return stopped('account', takes === null ? NO_GAS_PRICE.words : READING);
    const gas = owner !== null && takes ? gasOf(owner, purse.chainId, purse.coin, takes) : null;
    const facts = payFacts(purses, purse, rows, gas ? keptBack(gas) : ZERO, now());
    if (!facts) return stopped('account', WALLET_UNREAD.words);
    const view = previewOf(draft, wayTo({ ...facts, byUs }), { places: glance.places(), decimals: facts.decimals });
    return gas ? withGas(view, gas) : view;
  }
  function noPurse(purses: readonly Purse[], coin: string): string {
    if (purses.some((one) => one.coin === coin && one.has === null)) return WALLET_UNREAD.words;
    const other = sumOf(glance.others().map((one) => (one.asset === coin ? (dec(one.amount) ?? ZERO) : ZERO)));
    return other > ZERO
      ? `The ${str(other)} ${coin} in your wallet are another coin with the same name, so they can’t be sent from here.`
      : `Your wallet holds no ${coin} that can be sent.`;
  }

  // ---------------------------------------------------------------- what the exchange and the network say this second

  async function listed(owner: string): Promise<readonly Listed[] | Refusal> {
    const answer = await account().withdrawals(owner);
    if (answer.ok) return answer.data.value;
    return answer.code?.endsWith('not_offered') ? [] : said(answer);
  }
  async function outNow(
    owner: string,
    /** Whether to look at the open trades too: only what is shown needs them. */
    looks = false,
  ): Promise<{ facts: OutFacts; list: readonly Listed[]; asset: VenueWithdrawalAsset; terms: VenueWithdrawalTerms } | Refusal> {
    const [sum, open] = await Promise.all([deps.summary(owner), looks ? deps.positions(owner) : null]);
    if (!sum.ok) return said(sum);
    const trades = open?.ok ? open.data.value : null;
    const { asset } = sum.data.value;
    const [cost, list] = await Promise.all([account().withdrawalTerms(owner, asset), listed(owner)]);
    if (!cost.ok) return said(cost);
    if ('refused' in list) return list;
    const stands = accountStanding(owner);
    const its = book(owner)
      .list()
      .filter((one) => ofAccount(one, stands));
    const waits = gone('trading', its, list, now());
    const facts = outFacts(sum.data.value, cost.data.value, { waits, exchange: exchange(), hides: deps.hides, trades });
    return facts ? { facts, list, asset, terms: cost.data.value } : NO_LIMIT;
  }
  async function inNow(
    owner: string,
  ): Promise<{ facts: InFacts; funds: Awaited<ReturnType<typeof readWalletFunds>>; read: Node } | Refusal> {
    const up = await account().status();
    if (!up.ok) return said(up);
    const route = up.data.enabled && up.data.available ? doorIn(up.data) : null;
    if (!route) return NO_DOOR;
    const network = networkOf(route);
    const read = node(owner, route.chainId);
    if (!read) return silent(owner, route.chainId, network);
    const funds = await readWalletFunds(read, route, owner);
    if (!funds.token.known || !funds.gas.known) return WALLET_UNREAD;
    const waits = gone(route, book(owner).list(), [], now());
    const gas = { coin: gasToken(route.chainId).symbol, has: dec(funds.gas.amount) ?? ZERO };
    const may = sub(dec(funds.token.amount) ?? ZERO, waits);
    if (route.circle && !deps.sign) return NO_DOOR;
    const byUs = !route.circle && (await handsIt(owner, route));
    return { facts: { coin: depositCoin(route), exchange: exchange(), route, network, may, gas, byUs }, funds, read };
  }
  /** Into the person's own places our service hands it in only for a wallet that they brought. One that we made says itself which account it is for. */
  const handsIt = async (owner: string, coin: Coin): Promise<boolean> =>
    !deps.ours(owner) && (await deps.byUs?.takes(owner, coin)) === true;
  const SENT_BY_US = (network: string): string => `Your wallet signs. We send it on ${network} and pay the network fee`;
  const OR_NEVER = '. If it hasn’t arrived after ten minutes, it has expired';

  // ---------------------------------------------------------------- the review

  /** The same amount, sent this way a moment ago: from here, or as the exchange lists it. */
  function twinOf(entry: Goes, rows: readonly Entry[], list: readonly { at: number; amount: Dec }[]) {
    const at = now();
    const own = rows.find(
      (one) =>
        sameWay(one, entry) &&
        (one.is === 'left' || one.is === 'asking' || one.doubt) &&
        (one.is === 'asking' || at - (one.sentAt ?? one.at) < AGAIN_MS + (one.doubt ? WALLET_MS : 0)),
    );
    if (own) {
      // Their wallet had sent exactly this before, maybe from another device, and turned a second one away.
      const isTold = own.is === 'over' && own.count === null && own.sentAt !== null;
      return { words: own.is === 'left' ? 'already went this way' : 'got no answer', at: own.sentAt ?? own.at, isTold };
    }
    const other = list.find((one) => same(one.amount, entry.signed) && at - one.at < AGAIN_MS);
    return other ? { words: 'already went this way', at: other.at, isTold: false } : null;
  }

  async function review(draft: MoneyDraft): Promise<MoneyReviewed | Refused> {
    const one = await looked(draft);
    if (!isRefusal(one)) return one;
    const why = { refused: one.refused, words: one.words };
    return passes(one) ? { ...why, again: true } : why;
  }
  async function looked(draft: MoneyDraft): Promise<MoneyReviewed | Refusal> {
    const elsewhere = notHere(draft);
    if (elsewhere) return no('next.stopped', elsewhere.problems[0]!.words);
    const up = status();
    if (!up) return UNREAD;
    // what lies in the wallet isn't the exchange's, and leaves it also while that one plays
    if (stays(up) && (draft.from === 'trading' || (draft.do === 'move' && draft.to === 'trading'))) return PLAY;
    const { owner } = acting();
    if (!owner) return NO_WALLET;
    if (draft.from !== 'trading' && (await deps.frozen()) === true) return frozenIn(draft);
    const rows = walletRows(owner);
    if (isRefusal(rows)) return rows;
    const to = draft.do === 'send' ? readTo(draft.to, owner, await deps.nobodys?.()) : null;
    if (to && 'words' in to) return no('next.stopped', to.words);
    const till = draft.from === 'spending' || draft.to === 'spending' ? await deps.till(rows) : null;
    if (till && isRefusal(till)) return till;
    const answer = await (draft.do === 'send'
      ? draft.from === 'trading'
        ? reviewOut(draft, owner, rows, to!.address)
        : reviewTo(draft, owner, rows, to!.address)
      : draft.from === 'trading'
        ? reviewOut(draft, owner, rows, null, till)
        : till && draft.from === 'wallet'
          ? reviewFill(draft, owner, rows, till)
          : till
            ? reviewPayout(draft, owner, rows, till)
            : reviewIn(draft, owner, rows));
    if (isRefusal(answer)) return answer;
    const { shown: view, entry, words, steps, twin, terms = null } = answer;

    const key = JSON.stringify([owner, draft]);
    const before = lastSeen.get(key);
    lastSeen.set(key, view);
    const changed = (
      [
        ['amount', 'Amount'],
        ['fee', 'Fee'],
        ['arrives', 'Arrives'],
      ] as const
    ).flatMap(([field, called]) => {
      const [was, is] = [before?.[field] ?? null, view[field]];
      return was !== null && is !== null && was !== is ? [`${called}: ${many(was, entry.coin)} before, ${many(is, entry.coin)} now`] : [];
    });
    const must: Must[] = [
      ...(answer.must ?? []),
      ...(twin
        ? [
            {
              must: 'accept' as const,
              id: AGAIN,
              words: twin.isTold
                ? `You sent ${many(entry.amount, entry.coin)} this way at ${clockTime(twin.at)}. Send another?`
                : `Once more: ${many(entry.amount, entry.coin)} ${twin.words} ${ago(now() - twin.at)}.`,
            },
          ]
        : []),
    ];
    const plain: Plain = {
      id: entry.id,
      draft: { ...draft, amount: entry.amount },
      preview: view,
      words,
      steps,
      must,
      until: entry.at + REVIEW_MS,
      ...(changed.length > 0 ? { changed } : {}),
    };
    const one = frozen(plain) as MoneyReviewed;
    made.set(one, { entry: frozen(entry), before: new Map(rows.map((each) => [each.id, stage(each)])), terms });
    return one;
  }
  /** A review without its seal, which only this file puts on. */
  type Plain = Pick<MoneyReviewed, 'id' | 'draft' | 'preview' | 'words' | 'steps' | 'must' | 'until' | 'changed'>;
  type Looked = {
    shown: MoneyPreview;
    entry: Entry;
    words: string;
    steps: string[];
    twin: ReturnType<typeof twinOf>;
    must?: readonly Must[];
    terms?: Terms | null;
  };
  const stopOf = (view: MoneyPreview): Refusal | null => {
    const stops = view.problems.find((one) => one.weight === 'stops');
    return stops || view.amount === null || view.fee === null ? no('next.stopped', stops?.words ?? 'How much?') : null;
  };
  function blank(kind: Entry['kind'], owner: string, view: MoneyPreview, to: string | null = null): Entry {
    const at = now();
    const id = `${kind}:${at.toString(36)}.${(reviews += 1)}.${page}`;
    const coin = view.way!.asset;
    return {
      id,
      kind,
      to,
      into: null,
      onward: false,
      passed: null,
      signature: null,
      until: null,
      owner,
      account: accountStanding(owner),
      asset: coin,
      coin,
      amount: view.amount!,
      fee: view.fee!,
      signed: view.amount!,
      takes: view.takes,
      network: view.way!.network ?? null,
      way: null,
      door: null,
      gas: null,
      key: `venue-withdraw:${low(owner)}:${id}`,
      at,
      is: 'sign',
      code: false,
      approval: null,
      confirmedAt: null,
      sentAt: null,
      endedAt: null,
      nonce: null,
      count: null,
      tx: null,
      call: null,
      by: null,
      why: null,
      back: false,
      ended: null,
      doubt: false,
      raise: null,
      raisedAt: null,
    };
  }

  async function mustFor(address: string, coin: string, network: string | null, chainId: number | null, rows: readonly Entry[]) {
    const [known, contract] = await Promise.all([deps.known(), chainId === null ? null : deps.contract(chainId, address)]);
    const here = rows.flatMap((one) => (one.to !== null && one.is === 'left' ? [one.to] : []));
    return mustOf({ address, coin, network, contract, known: { ...known, to: [...known.to, ...here] } });
  }
  async function reviewOut(
    draft: MoneyDraft,
    owner: string,
    rows: readonly Entry[],
    to: string | null,
    till: TillFacts | null = null,
  ): Promise<Looked | Refusal> {
    // the service decides it again, but after the person has proven who they are: here it costs them nothing
    if (to !== null && (await deps.verified()) === false) return UNVERIFIED;
    const told = await outNow(owner, true);
    if (isRefusal(told)) return told;
    const { facts, list, asset } = told;
    const goes = till ? outToSpending(facts, till) : wayOut(facts, to !== null);
    const way = till ? facts.ways.find((one) => one.chainId === till.door.chainId) : facts.way;
    if (!goes || !way) return NO_TILL;
    const view = previewOf(draft, goes, { places: glance.places(), held: facts.held, feels: glance.feels });
    const stops = stopOf(view);
    if (stops) return stops;
    const { networkFee, beside } = costOf(way)!;
    const signed = str(sub(dec(view.amount)!, beside));
    // Into their own wallet it stays theirs.
    const limit = to === null && !till ? null : await deps.limit(till ? 'to spending' : 'trading', signed);
    if (limit !== null) return no('next.limit', limit);
    const payday = draft.do === 'move' ? draft.payday : undefined;
    if (
      payday &&
      (to !== null ||
        !payday.startsWith('pay-yourself:rule:') ||
        !deps.payday?.allowed(payday, owner, view.amount!, till ? 'spending' : 'wallet'))
    )
      return no('next.payday', 'Check this payday and what can leave trading now.');
    const entry: Entry = {
      ...blank('withdraw', owner, view, to),
      ...(payday ? { key: payday } : {}),
      into: till?.door.address ?? null,
      asset,
      signed,
      way: { id: way.id, networkFee: str(networkFee), beside: str(beside), route: way.route ?? null },
    };
    if (strangers(rows, list).some((one) => same(one.amount, signed)) || heldBy(rows, entry)) return HELD;
    const on = view.way!.network ? ` on ${view.way!.network}` : '';
    const where = till ? 'in Spending' : to === null ? 'in your wallet' : `at ${short(to)}`;
    return {
      shown: view,
      entry,
      ...(to === null ? {} : { must: await mustFor(to, facts.coin, view.way!.network ?? null, way.chainId, rows) }),
      words: till
        ? `Move ${many(view.amount!, facts.coin)} from trading to Spending. ${many(view.arrives!, facts.coin)} can be spent${about(view.takes)}.`
        : to === null
          ? `Take ${many(view.amount!, facts.coin)} out of trading. ${many(view.arrives!, facts.coin)} arrives in your wallet${on}${about(view.takes)}.`
          : `Send ${many(view.amount!, facts.coin)} from trading to ${to}. ${many(view.arrives!, facts.coin)} arrives there${on}${about(view.takes)}.`,
      steps: [
        'Confirm it’s you, if asked',
        beside > ZERO
          ? `Your wallet signs for ${many(signed, facts.coin)}. ${facts.exchange} charges ${many(str(beside), facts.coin)} on top`
          : 'Your wallet signs',
        'It leaves trading',
        `It arrives ${where}${on}`,
      ],
      twin: twinOf(
        entry,
        rows,
        list
          .filter((one) => one.status !== 'failed' && (one.destination === null || low(one.destination) === low(goal(entry) ?? owner)))
          .map((one) => ({ at: Date.parse(one.askedAt), amount: one.amount })),
      ),
    };
  }
  /**
   * What the wallet pays into trading. The chain names only the wallet, so where the exchange reads it, which is practice alone, the payment says itself
   * which account it was confirmed for. Null: nobody knows which one.
   */
  function callIn(route: DoorIn, units: bigint, { owner, account: its }: Pick<Entry, 'owner' | 'account'>) {
    // sent straight to Circle's contract the money is lost: that way has a call of its own (`overCircle`)
    if (route.circle) return null;
    const call = callOf(route, units);
    if (!route.namesAccount || !deps.ours(owner)) return call;
    return its === null ? null : { ...call, data: withDepositAccount(call.data, its) };
  }
  async function reviewIn(draft: MoneyDraft, owner: string, rows: readonly Entry[]): Promise<Looked | Refusal> {
    const [told, seen] = await Promise.all([inNow(owner), account().deposits(owner)]);
    if (isRefusal(told)) return told;
    const { facts, funds, read } = told;
    const { route, coin, network } = facts;
    const view = previewOf(draft, wayIn(facts), { places: glance.places() });
    const stops = stopOf(view);
    if (stops) return stops;
    const units = toTokenUnits(view.amount!, route.tokenDecimals);
    if (units === null) return no('next.stopped', `Too many decimal places for ${coin}.`);
    const plain = blank('deposit', owner, view);
    const call = callIn(route, units, plain);
    if (!call && !route.circle) return NO_ACCOUNT;
    // what our service hands in costs the wallet nothing, and the rest was looked at with the amount
    const fee = facts.byUs
      ? null
      : await (call ? estimateCallFee(read, route.chainId, { from: owner, ...call }) : circleCallFee(read, route.chainId));
    const checked = fee && checkDeposit({ amount: view.amount!, route, funds, fee });
    if (checked?.ok === false) return no(`next.${checked.stop.kind}`, STOPS[checked.stop.kind]);
    if (fee?.known === false) return NO_GAS_PRICE;
    const gas = fee && gasOf(owner, route.chainId, facts.gas.coin, fee.amount);
    const entry: Entry = {
      ...plain,
      door: { chainId: route.chainId, token: low(route.token), decimals: route.tokenDecimals, address: low(route.address) },
      gas,
      by: gas ? null : moveIdOf(owner, plain.id),
    };
    if (heldBy(rows, entry)) return HELD;
    const list = seen.ok ? seen.data.value.map((one) => ({ at: Date.parse(one.seenAt), amount: one.amount })) : [];
    return {
      shown: gas ? withGas(view, gas) : view,
      entry,
      words: `Move ${many(view.amount!, coin)} from your wallet to trading. ${route.circle ? `${many(view.arrives!, coin)} arrives` : 'It arrives'}${about(view.takes) || ' once the exchange detects it'}.`,
      steps: [
        ...(route.circle ? [`Your wallet allows Circle to take ${many(view.amount!, coin)}, once`] : []),
        gas ? `Your wallet signs and sends it on ${network}. ${takes(gas)}` : SENT_BY_US(network),
        route.circle ? `Circle transfers it for a fee of ${many(view.fee!, coin)}` : 'The network confirms it',
        `It arrives in trading${gas ? '' : OR_NEVER}`,
      ],
      twin: twinOf(entry, rows, list),
    };
  }
  /** What the network takes, beside the figures of the way. */
  const withGas = (view: MoneyPreview, { coin: asset, fee: amount, most }: Gas): MoneyPreview => {
    const price = dec(glance.price(asset));
    const worth = (of: Dec): Dec | null => (price === null ? null : str(times(dec(of) ?? ZERO, price)));
    return {
      ...view,
      gas: { asset, amount, worth: worth(amount), ...(most === undefined ? {} : { most: { amount: most, worth: worth(most) } }) },
    };
  };
  /** One that they brought names its fee itself, so nobody here can promise the most of it. */
  const gasOf = (owner: string, chainId: number, coin: string, fee: Dec): Gas => ({
    coin,
    fee,
    ...(deps.ours(owner) ? { most: ceilingOf(fee, chainId) } : {}),
  });
  const takes = ({ coin, fee, most }: Gas): string =>
    `Network fee about ${roughly(fee)} ${coin}${most === undefined ? '' : `, at most ${shown(most)}`}`;
  /** What the network may take of its own coin is kept back twice over: it gets dearer between reading and sending, and some take more than they estimate. */
  const keptBack = ({ fee, most }: Gas): Scaled => dec(most ?? roughUp(2n * (dec(fee) ?? ZERO)))!;
  /** Their own protected account is paid like anybody, and counts for no limit. Only what stops all payments stops that too. */
  async function limitTo(to: string, coin: { readonly chainId: number; readonly token: string | null }, much: Dec): Promise<string | null> {
    const said = await deps.limit(coin, much);
    return said !== null && (await deps.staysTheirs(coin.chainId, to)) ? deps.limit('to spending', much) : said;
  }
  async function reviewTo(draft: ToSomebody, owner: string, rows: readonly Entry[], to: string): Promise<Looked | Refusal> {
    const purses = await deps.purses(owner);
    if (isRefusal(purses)) return purses;
    const purse = purseFor(purses, draft.asset, draft.amount, draft.network);
    if (!purse) return no('next.stopped', noPurse(purses, draft.asset));
    const { chainId, network, token, decimals, coin } = purse;
    if (purses.some((one) => one.token !== null && low(one.token) === to))
      return no('next.stopped', 'This is the coin’s own contract address. Anything sent there is lost.');
    const read = node(owner, chainId);
    if (!read) return silent(owner, chainId, network);
    // what a payment of one unit costs to this address: the size of a payment changes nothing about that
    const byUs = (await deps.byUs?.takes(owner, purse)) === true;
    const fee = byUs ? null : await estimateCallFee(read, chainId, { from: owner, ...callOf({ token, address: to }, 1n) });
    if (fee?.known === false) return NO_GAS_PRICE;
    const gas = fee && gasOf(owner, chainId, gasToken(chainId).symbol, fee.amount);
    const facts = payFacts(purses, purse, rows, gas && keptBack(gas), now());
    if (!facts) return WALLET_UNREAD;
    const view = previewOf(draft, wayTo({ ...facts, byUs }), { places: glance.places(), decimals });
    const stops = stopOf(view);
    if (stops) return stops;
    if (fee && token !== null && (dec(fee.amount) ?? ZERO) > facts.gas.has) return no('next.gas_short', STOPS.gas_short);
    const [limit, gate, passed, must] = await Promise.all([
      limitTo(to, { chainId, token }, view.arrives!),
      signingGate(createProtocolApi(api()), owner),
      deps.passed(owner, chainId),
      mustFor(to, coin, network, chainId, rows),
    ]);
    if (limit !== null) return no('next.limit', limit);
    if (gate.kind === 'refused') return GATES[gate.key];
    const terms = gate.kind === 'needed' ? gate.status : null;
    const made = blank('send', owner, view, to);
    const entry: Entry = {
      ...made,
      signed: view.arrives!,
      door: { chainId, token: token && low(token), decimals, address: to },
      gas,
      by: byUs ? moveIdOf(owner, made.id) : null,
    };
    if (heldBy(rows, entry)) return HELD;
    return {
      shown: gas ? withGas(view, gas) : view,
      entry,
      must: [...must, ...(terms ? [{ must: 'accept' as const, id: 'terms', words: terms.text }] : [])],
      terms,
      words: `Send ${many(view.arrives!, coin)} from your wallet to ${to} on ${network}.`,
      steps: [
        ...(terms ? ['Your wallet signs the terms. That moves nothing'] : []),
        gas ? `Your wallet signs and sends it on ${network}. ${takes(gas)}` : SENT_BY_US(network),
        `It arrives at ${short(to)} once the network confirms it${fee ? '' : OR_NEVER}`,
      ],
      twin: twinOf(
        entry,
        rows,
        (passed ?? []).flatMap((one) =>
          one.to === to && one.token === entry.door!.token ? [{ at: one.at, amount: str(ofUnits(one.units, decimals)) }] : [],
        ),
      ),
    };
  }
  /** Out of the wallet into Spending: a payment like any other, to an address that is the person's own. */
  async function reviewFill(draft: MoneyDraft, owner: string, rows: readonly Entry[], till: TillFacts): Promise<Looked | Refusal> {
    const { chainId, network, token, decimals, address } = till.door;
    const purses = await deps.purses(owner);
    if (isRefusal(purses)) return purses;
    const read = node(owner, chainId);
    if (!read) return silent(owner, chainId, network);
    const byUs = await handsIt(owner, { chainId, token });
    const known = fillFacts(purses, till, rows);
    const facts = known && { ...known, byUs };
    if (!facts) return WALLET_UNREAD;
    const view = previewOf(draft, toSpending(facts, till), { places: glance.places(), decimals });
    const stops = stopOf(view);
    if (stops) return stops;
    const units = toTokenUnits(view.amount!, decimals)!;
    const [fee, gate, passed, stopped] = await Promise.all([
      byUs ? null : estimateCallFee(read, chainId, { from: owner, ...callOf({ token, address }, units) }),
      signingGate(createProtocolApi(api()), owner),
      deps.passed(owner, chainId),
      deps.limit('to spending', view.amount!),
    ]);
    if (stopped !== null) return no('next.limit', stopped);
    if (fee?.known === false) return NO_GAS_PRICE;
    if (fee && (dec(fee.amount) ?? ZERO) > facts.gas.has) return no('next.gas_short', STOPS.gas_short);
    const gas = fee && gasOf(owner, chainId, facts.gas.coin, fee.amount);
    if (gate.kind === 'refused') return GATES[gate.key];
    const terms = gate.kind === 'needed' ? gate.status : null;
    const plain = blank('fill', owner, view);
    const entry: Entry = {
      ...plain,
      into: address,
      door: { chainId, token, decimals, address },
      gas,
      by: gas ? null : moveIdOf(owner, plain.id),
    };
    if (heldBy(rows, entry)) return HELD;
    return {
      shown: gas ? withGas(view, gas) : view,
      entry,
      must: terms ? [{ must: 'accept', id: 'terms', words: terms.text }] : [],
      terms,
      words: `Move ${many(view.amount!, till.coin)} from your wallet to Spending. It can be spent${about(view.takes) || ' once the network confirms it'}.`,
      steps: [
        ...(terms ? ['Your wallet signs the terms. That moves nothing'] : []),
        gas ? `Your wallet signs and sends it on ${network}. ${takes(gas)}` : SENT_BY_US(network),
        'The network confirms it',
        `It arrives in Spending${gas ? '' : OR_NEVER}`,
      ],
      twin: twinOf(
        entry,
        rows,
        (passed ?? []).flatMap((one) =>
          one.to === address && one.token === token ? [{ at: one.at, amount: str(ofUnits(one.units, decimals)) }] : [],
        ),
      ),
    };
  }
  /** Out of Spending. It always goes to the person's own wallet, and to trading only from there. */
  async function reviewPayout(draft: MoneyDraft, owner: string, rows: readonly Entry[], till: TillFacts): Promise<Looked | Refusal> {
    const onward = draft.do === 'move' && draft.to === 'trading' ? await inNow(owner) : null;
    if (onward && isRefusal(onward)) return onward;
    if (till.may === null)
      return no('next.unread', 'Your available Spending balance can’t be read right now. Nothing was sent. Try again in a moment.');
    const view = previewOf(draft, fromSpending(till, onward?.facts ?? null), { places: glance.places() });
    const stops = stopOf(view);
    if (stops) return stops;
    const { chainId, token, decimals } = till.door;
    const made = blank('payout', owner, view);
    const entry: Entry = {
      ...made,
      key: moveIdOf(owner, made.id),
      onward: onward !== null,
      door: { chainId, token, decimals, address: low(owner) },
    };
    if (heldBy(rows, entry)) return HELD;
    const what = many(view.amount!, till.coin);
    return {
      shown: view,
      entry,
      words: onward
        ? `Move ${what} from Spending to trading through your wallet. It arrives${about(view.takes) || ' once the exchange detects it'}.`
        : `Move ${what} from Spending to your wallet. ${many(view.arrives!, till.coin)} arrives there on ${till.door.network}.`,
      steps: [
        'Your wallet signs to receive the money. That moves nothing yet',
        'It leaves Spending',
        'It arrives in your wallet',
        ...(onward
          ? [
              onward.facts.byUs ? SENT_BY_US(onward.facts.network) : `Your wallet signs again and sends it on ${onward.facts.network}`,
              'It arrives in trading',
            ]
          : []),
      ],
      twin: twinOf(entry, rows, []),
    };
  }
  /** One that has no answer yet holds back the same amount. What the wallet paid and nobody has seen for an hour only asks. */
  const heldBy = (rows: readonly Entry[], entry: Goes): boolean =>
    rows.some(
      (one) =>
        open(one) &&
        sameWay(one, entry) &&
        (one.kind === 'withdraw' || one.kind === 'payout' || now() - (one.sentAt ?? one.at) < UNSEEN_MS),
    );

  // ---------------------------------------------------------------- the one confirmation

  function outcomeOf(one: Entry): MoneyOutcome {
    if (one.is === 'over') return refusal(no('next.refused', one.why ?? 'Cancelled. Nothing was sent.'));
    return open(one) ? { result: 'unanswered', move: one.id, words: UNANSWERED } : { result: 'accepted', move: one.id };
  }
  const memoryFails = (error: unknown): boolean => error instanceof BookUnread || error instanceof DOMException;

  function send(reviewed: MoneyReviewed, given: MoneyGiven = {}): Promise<MoneyOutcome> {
    const mine = made.get(reviewed);
    if (!mine) return Promise.resolve(refusal(no('next.not_reviewed', 'Review it first. Nothing was sent.')));
    // three presses are one move: the second and the third get the first one's answer
    if (mine.sending) return mine.sending;
    const left = undone(reviewed.must, given, mine.entry.to);
    if (left) return Promise.resolve(refusal(left));
    const run = press((gone) => leave(reviewed, mine, gone)).catch((error: unknown): MoneyOutcome => {
      if (handed.has(reviewed.id)) return { result: 'unanswered', move: reviewed.id, words: UNANSWERED };
      if (memoryFails(error)) return refusal(NO_MEMORY);
      throw error;
    });
    mine.sending = run;
    const free = () => {
      if (!(book(mine.entry.owner).read() ?? []).some((one) => one.id === reviewed.id)) mine.sending = undefined;
    };
    // refused before anything was written down: the same review can be pressed again
    run.then((answer) => (answer.result === 'refused' ? free() : undefined), free);
    return run;
  }

  async function leave(reviewed: MoneyReviewed, { entry, before, terms }: Made, gone: AbortSignal | undefined): Promise<MoneyOutcome> {
    const { owner } = entry;
    const answer = await alone(
      owner,
      async (): Promise<MoneyOutcome> => {
        const kept = book(owner);
        const already = kept.of(entry.id);
        if (already) return outcomeOf(already);
        if (acting().owner !== owner) return refusal(NO_WALLET);
        if (now() > reviewed.until)
          return refusal(no('next.review_old', 'These figures are over a minute old. Nothing was sent. Review it again.'));
        if (kept.list().some((one) => stage(one) !== 'nothing' && stage(one) !== before.get(one.id)))
          return refusal(no('next.turn_passed', 'You moved money after this review. Nothing was sent. Review it again.'));
        const refused = await gateOf(entry, terms, gone);
        if (gone?.aborted) return refusal(LEFT);
        if (refused) return refusal(refused);
        // one that still waited for the person never left, and this one takes its place
        for (const one of kept.list())
          if ((one.is === 'confirm' || one.is === 'sign') && !begun(one)) end(kept, one.id, 'Replaced by a newer transfer.');
        kept.put(entry);
        // read back: what can't be found again may not leave
        if (!kept.of(entry.id)) return refusal(NO_MEMORY);
        const why = await carried(kept, entry.id, { passkey: true }, gone);
        const current = kept.of(entry.id)!;
        return current.is === 'over' && why ? refusal(why) : outcomeOf(current);
      },
      true,
    );
    moved();
    return answer?.done ?? refusal(BUSY);
  }
  /** What our service asks before this move. Spending asks by itself before it pays anything out. */
  const gateOf = async (one: Entry, terms: Terms | null, gone?: AbortSignal): Promise<Refusal | null> => {
    if (one.kind === 'send' || one.kind === 'fill') return agreed(one.owner, terms, gone);
    if (one.kind === 'payout') return one.onward ? admitted(one.owner, 'deposit', gone) : null;
    return admitted(one.owner, one.kind, gone);
  };
  /**
   * Before a person sends to somebody they agree once to a text, by signing it with this wallet. `terms`: what they just agreed to in the
   * review. Our service keeps it, and says who may send at all.
   */
  async function agreed(owner: string, terms: Terms | null, gone: AbortSignal | undefined): Promise<Refusal | null> {
    const protocol = createProtocolApi(api());
    const gate = await signingGate(protocol, owner);
    if (gate.kind === 'ok') return null;
    if (gate.kind === 'refused') return GATES[gate.key];
    if (terms?.version !== gate.status.version || terms.message !== gate.status.message)
      return no('next.terms', 'There are terms to accept first. Nothing was sent. Review it again.');
    const signed = await acting().sign({ kind: 'message', message: terms.message }, gone);
    if (gone?.aborted) return LEFT;
    if (signed.status !== 'signed')
      return no(
        'next.not_agreed',
        `${signed.status === 'failed' ? sentence(signed.message) : 'Rejected in your wallet.'} Nothing was sent.`,
      );
    const kept = await protocol.representationAccept({ address: owner, version: terms.version, signature: signed.signature });
    return kept.ok ? null : said(kept);
  }
  /** Asked before the person proves who they are. A wallet that isn't connected any more connects once, and is asked about again. */
  async function admitted(owner: string, kind: 'withdraw' | 'deposit', gone: AbortSignal | undefined): Promise<Refusal | null> {
    let answer = await deps.allowed(owner, kind);
    if (!answer.ok && /^protocol\.venue_connection_(none|expired)$/.test(answer.code ?? '')) {
      const joined = await acting().connect(owner, gone);
      if (!joined.ok)
        return no('next.not_connected', `${sentence(joined.detail || 'Your wallet didn’t confirm that it is yours')} Nothing was sent.`);
      answer = await deps.allowed(owner, kind);
    }
    return answer.ok ? null : said(answer);
  }
  const end = (kept: Book, id: string, why: string | null, more: Partial<Entry> = {}, from?: Entry['is']) =>
    kept.change(id, { is: 'over', why, endedAt: now(), approval: null, ...more }, from);

  type Proof = { passkey: true } | { totpCode: string };
  /** While a press is at work, no row says that it waits for the person. */
  async function carried(kept: Book, id: string, proof: Proof, gone: AbortSignal | undefined): Promise<Refusal | null> {
    deps.works?.(id);
    if (gone) lefts.set(id, gone);
    try {
      return await carry(kept, id, proof);
    } finally {
      lefts.delete(id);
      deps.works?.(null);
    }
  }
  /** Goes on from where it stands, as far as it comes without the person. Null: it moved, or says itself what it waits for. */
  async function carry(kept: Book, id: string, proof: Proof): Promise<Refusal | null> {
    const first = kept.of(id)!;
    // the service says before anything leaves whether it wants to hear once more who they are. Only then are they asked
    if (first.is === 'sign' && first.approval === null && (first.kind === 'withdraw' || first.kind === 'payout')) {
      const refused = await (first.kind === 'withdraw' ? withdraw(kept, first) : payout(kept, first));
      if (kept.of(id)!.is !== 'confirm') return refused ?? goesOn(kept, id);
    }
    if (kept.of(id)!.is === 'confirm') {
      const refused = await confirm(kept, kept.of(id)!, proof);
      if (refused) return refused;
    }
    const one = kept.of(id)!;
    if (one.is !== 'sign') return null;
    if (one.kind === 'withdraw') return withdraw(kept, one);
    if (one.kind === 'deposit') return deposit(kept, one);
    if (one.kind === 'payout') return (await payout(kept, one)) ?? goesOn(kept, id);
    return paySomebody(kept, one);
  }

  async function confirm(kept: Book, one: Entry, proof: Proof): Promise<Refusal | null> {
    const answer = await deps.confirm(
      api(),
      one.kind === 'payout'
        ? {
            scope: 'bank.step_up.ownMoves.toWallet',
            purpose: 'ownMoves.toWallet',
            target: low(one.owner),
            amount: one.amount,
            fields: outOf(one),
          }
        : {
            scope: 'trade.step_up.venue.withdraw',
            purpose: 'venue.withdraw',
            target: one.key,
            amount: one.signed,
            fields: {
              withdrawalKey: one.key,
              owner: one.owner,
              subAccount: '',
              asset: one.asset,
              amount: one.signed,
              destination: goal(one) ?? one.owner,
            },
          },
      proof,
    );
    if (answer.ok) {
      kept.change(one.id, { is: 'sign', approval: answer.data.stepUpApprovalId, confirmedAt: now(), why: null });
      return null;
    }
    const code = answer.code ?? '';
    if (code === 'stepUp.no_passkey' || code === 'portal.passkey_unavailable') {
      kept.change(one.id, { code: true, why: null });
      return null;
    }
    const words =
      code === 'portal.passkey_stopped'
        ? no(code, 'Your passkey didn’t confirm it. Nothing was sent.')
        : code === 'auth.mfa_not_enrolled' || code === 'auth.mfa_required'
          ? no(code, 'Withdrawals need a passkey or an authenticator app, and you have neither yet. Add one first.')
          : code === 'auth.mfa_invalid'
            ? no(code, 'Wrong code. Enter the newest one.')
            : code.startsWith('portal.')
              ? no(code, 'Your passkey didn’t work here. Nothing was sent. Try again.')
              : said(answer);
    kept.change(one.id, { why: words.words });
    return words;
  }
  /** What the last try said. The move waits for the person where it stood. */
  const waits = (kept: Book, id: string, refused: Refusal): Refusal => {
    kept.change(id, { why: refused.words });
    return refused;
  };
  const ends = (kept: Book, id: string, refused: Refusal): Refusal => {
    end(kept, id, refused.words);
    return refused;
  };

  /** Whether the exchange still does what the person read. Null: it does. */
  function moreNow(one: Entry, { facts, list, terms, asset }: Exclude<Awaited<ReturnType<typeof outNow>>, Refusal>): string | null {
    if (!ofAccount(one, accountStanding(one.owner))) return ELSE;
    const { way } = one;
    const now = withdrawWays(terms).find((each) => each.id === way!.id);
    const cost = now && costOf(now);
    if (!cost || asset !== one.asset) return `This withdrawal route has closed. ${LOOK_AGAIN}`;
    const [was, is] = [add(dec(way!.networkFee)!, dec(way!.beside)!), add(cost.networkFee, cost.beside)];
    if (is > was || cost.networkFee > dec(way!.networkFee)!)
      return `The fee is ${many(str(is), one.coin)} now, and you saw ${many(str(was), one.coin)}. ${LOOK_AGAIN}`;
    if ((dec(one.amount) ?? ZERO) > facts.may) return `Less than that may leave now. ${LOOK_AGAIN}`;
    return strangers(book(one.owner).list(), list).some((each) => same(each.amount, one.signed)) ? HELD.words : null;
  }

  async function withdraw(kept: Book, one: Entry): Promise<Refusal | null> {
    const safe = () =>
      !one.key.startsWith('pay-yourself:rule:') ||
      (one.to === null && deps.payday?.allowed(one.key, one.owner, one.amount, one.into === null ? 'wallet' : 'spending') === true);
    if (!safe()) return ends(kept, one.id, no('next.payday', 'Check this payday and what can leave trading now.'));
    const told = await outNow(one.owner);
    if (isRefusal(told)) return waits(kept, one.id, told);
    const changed = moreNow(one, told);
    if (changed) return ends(kept, one.id, no('next.changed', changed));
    const elsewhere = one.into === null ? null : await otherTill(kept, one);
    if (elsewhere) return elsewhere;
    /** What can't be written down doesn't leave. */
    let unkept = false;
    let paydayStopped = false;
    const note = (next: Partial<Entry>) => {
      try {
        kept.change(one.id, next);
      } catch {
        unkept = true;
      }
    };
    const actions = createVenueActions(() => {
      const me = acting();
      return {
        ...me,
        owner: me.owner === one.owner ? me.owner : null,
        connect: (at) => me.connect(at, leftOf(one)),
        sign: async (request) => {
          const said = await me.sign(request, leftOf(one));
          return leftOf(one)?.aborted ? { status: 'rejected' } : said;
        },
        venue: {
          ...me.venue,
          // its number at the exchange is known before anybody signs, so it can be found again whatever happens next
          prepare: async (input) => {
            const answer = await me.venue.prepare(input);
            if (answer.ok) note({ nonce: answer.data.prepared.nonce });
            return unkept ? { ok: false, reason: 'error', code: NO_MEMORY.refused, message: NO_MEMORY.words } : answer;
          },
        },
      };
    }, NOT_AN_ORDER);
    const venueId = status()?.venue.id;
    const intent = {
      kind: 'withdraw' as const,
      asset: one.asset as VenueWithdrawalAsset,
      amount: one.signed,
      destination: goal(one) ?? one.owner,
      withdrawalKey: one.key,
      ...(one.way!.route ? { route: one.way!.route } : {}),
    };
    const run = () =>
      actions.run(intent, {
        stepUpApprovalId: one.approval,
        ...(venueId ? { venueId } : {}),
        onSigned: () => {
          note({ is: 'going', sentAt: now(), why: null });
          if (!unkept) handed.add(one.id);
        },
        leaves: () => {
          if (unkept) return false;
          paydayStopped = !safe();
          return !paydayStopped;
        },
      });
    let result: ActionResult;
    try {
      result = await run();
      // made ready before, in this browser, and never signed: we hold the lock, so no other tab is asking the wallet
      if (result.kind === 'waiting') result = await run();
    } catch (error) {
      if (kept.of(one.id)?.is !== 'going') throw error;
      result = { kind: 'unknown', clientOrderId: null, nonce: null };
    }
    if (unkept) throw new BookUnread('what leaves could not be written down');
    // A stop or the payday may have changed while the wallet was open. The owner signed.
    // Let the venue confirm the signed request never went out before offering another review.
    if (paydayStopped && result.kind === 'rejected')
      result = {
        kind: 'refused',
        code: 'next.payday',
        message: 'Your payday or trading limit changed. Review payday again.',
        beforeWallet: false,
      };
    const refusal = await after(kept, one.id, result);
    if (result.kind === 'outcome' && result.outcome.accepted && result.nonce) rememberPayday(one, result.nonce);
    return refusal;
  }
  function rememberPayday(one: Entry, nonce: string) {
    if (one.key.startsWith('pay-yourself:rule:')) void deps.payday?.recorded(one.key, one.owner, one.amount, nonce).catch(() => undefined);
  }
  async function after(kept: Book, id: string, result: ActionResult): Promise<Refusal | null> {
    if (result.kind === 'outcome') {
      if (!result.outcome.accepted)
        return ends(kept, id, no(result.outcome.refusal.code, `${sentence(result.outcome.refusal.detail)} Nothing was sent.`));
      kept.change(id, { is: 'left', nonce: result.nonce, sentAt: kept.of(id)?.sentAt ?? now(), why: null });
      return null;
    }
    if (result.kind === 'unknown') {
      kept.change(id, { is: 'asking', sentAt: kept.of(id)?.sentAt ?? now(), why: null });
      return null;
    }
    if (result.kind === 'rejected') {
      const one = kept.of(id);
      const turned = one && leftOf(one)?.aborted ? LEFT : no('next.wallet_rejected', 'Rejected in your wallet. Nothing was sent.');
      end(kept, id, turned.words);
      // our service forgets it too, so it can't be signed later from anywhere
      if (one && one.nonce !== null) await api().call(VENUE_ACTION_SETTLE, { actionKey: one.key });
      return turned;
    }
    if (result.kind === 'waiting')
      return waits(kept, id, no('next.wallet_waiting', 'Another request is still open in your wallet. Nothing was sent.'));
    const signed = kept.of(id)?.is === 'going';
    const why =
      result.kind === 'refused'
        ? no(
            result.code ?? 'next.refused',
            WAY_CHANGED[result.code ?? ''] ? `The way out changed since you looked. ${LOOK_AGAIN}` : sentence(result.message),
          )
        : no('next.wallet_failed', sentence(result.message || 'Your wallet didn’t sign'));
    // it was signed, so only the book of our service proves that it never went out. Asking also takes it back for good
    if (signed) {
      kept.change(id, { is: 'asking' });
      const now = await api().call(VENUE_ACTION_SETTLE, { actionKey: kept.of(id)!.key });
      if (now.ok && (now.data.state === 'never_sent' || now.data.state === 'refused')) return ends(kept, id, why);
      return null;
    }
    if (
      result.kind === 'wallet_failed' ||
      !result.code ||
      result.code === PREPARE_UNREAD ||
      result.code === 'edge.module_killed' ||
      result.code === 'edge.upstream_unwired' ||
      result.code === 'idempotency.in_progress'
    )
      return waits(kept, id, why);
    if (result.code === 'identity.step_up_required') {
      const again = no(result.code, 'That confirmation ran out. Confirm once more. Nothing was sent.');
      kept.change(id, { is: 'confirm', approval: null, why: kept.of(id)!.approval === null ? null : again.words });
      return again;
    }
    return ends(kept, id, why);
  }

  async function deposit(kept: Book, one: Entry): Promise<Refusal | null> {
    const { door } = one;
    const told = await inNow(one.owner);
    if (isRefusal(told)) return waits(kept, one.id, told);
    // the chain names the wallet and not the account behind it, so the exchange says right before it leaves which one that is
    const stood = one.account === null ? null : await account().deposits(one.owner);
    if (!ofAccount(one, accountStanding(one.owner))) return ends(kept, one.id, no('next.changed', ELSE));
    if (stood && !stood.ok) return waits(kept, one.id, UNREAD);
    const { facts, funds, read } = told;
    const { route } = facts;
    const elsewhere =
      route.chainId !== door!.chainId ||
      low(route.token) !== door!.token ||
      low(route.address) !== door!.address ||
      route.tokenDecimals !== door!.decimals;
    if (elsewhere) return ends(kept, one.id, no('next.changed', `The exchange’s deposit address has changed. ${LOOK_AGAIN}`));
    if ((dec(one.amount) ?? ZERO) > facts.may) return ends(kept, one.id, no('next.not_enough', STOPS.not_enough));
    if (one.by !== null) return handIn(kept, one);
    const units = toTokenUnits(one.amount, route.tokenDecimals)!;
    if (route.circle && !same(route.circle.fee, one.fee) && (dec(route.circle.fee) ?? ZERO) > (dec(one.fee) ?? ZERO))
      return ends(kept, one.id, no('next.changed', `Circle keeps ${many(route.circle.fee, one.coin)} now. ${LOOK_AGAIN}`));
    const over = route.circle ? await overCircle(kept, one, route, units) : null;
    if (over && isRefusal(over)) return over;
    const call = over ?? callIn(route, units, one);
    // written down before anybody knew which account it was for, so nobody can say where it belongs
    if (!call) return ends(kept, one.id, no('next.changed', ELSE));
    return goes(kept, one, { chainId: route.chainId, ...call }, read, (fee) => {
      const checked = checkDeposit({ amount: one.amount, route, funds, fee });
      return checked.ok ? null : no(`next.${checked.stop.kind}`, STOPS[checked.stop.kind]);
    });
  }
  /** Over Circle the wallet signs first that exactly this amount may be taken, once. Nothing leaves by that alone. */
  async function overCircle(kept: Book, one: Entry, route: VenueCircleRoute, units: bigint): Promise<Call | Refusal> {
    const { sign } = deps;
    const circle = sign && (await import('./circle').catch(() => null));
    if (!circle) return waits(kept, one.id, no('next.pay_away', 'This page couldn’t load what sends it. Nothing was sent. Try again.'));
    const its = { route, units, one, now: now() };
    try {
      const signed = await circle.permitted(its, (request, chainId) => sign(request, chainId, one.owner, leftOf(one)));
      if (leftOf(one)?.aborted) return ends(kept, one.id, LEFT);
      if ('status' in signed)
        return signed.status === 'rejected'
          ? ends(kept, one.id, no('next.wallet_rejected', 'Rejected in your wallet. Nothing was sent.'))
          : waits(kept, one.id, no('next.wallet_failed', `${sentence(signed.message)} Nothing was sent.`));
      kept.change(one.id, signed);
      return circle.callOver({ ...its, now: now() }, signed);
    } catch (error) {
      if (memoryFails(error)) throw error;
      if (circle.isTooLittle(error)) return ends(kept, one.id, no('next.below_minimum', STOPS.below_minimum));
      return waits(
        kept,
        one.id,
        no('next.wallet_failed', 'Your wallet didn’t sign it in a way that can be used. Nothing was sent. Try again.'),
      );
    }
  }
  /** Spending takes money in where the person saw it. Null: it does. */
  async function otherTill(kept: Book, one: Entry): Promise<Refusal | null> {
    const till = await deps.till(kept.list());
    if (isRefusal(till)) return waits(kept, one.id, till);
    return till.door.address === one.into
      ? null
      : ends(kept, one.id, no('next.changed', `Spending takes money in at another place now. ${LOOK_AGAIN}`));
  }

  /** What Spending is asked for. Its id is the move's own: asked twice, it is paid once. */
  const outOf = (one: Entry) => ({
    moveId: one.key,
    assetId: one.asset,
    amount: one.amount,
    wallet: low(one.owner),
    // a move that goes on to trading too: to the bank it ends in the wallet, so no other screen takes it for unfinished and pays the second half again
    direction: 'out' as const,
  });
  async function payout(kept: Book, one: Entry): Promise<Refusal | null> {
    if (one.signature === null) {
      const till = await deps.till(kept.list());
      if (isRefusal(till)) return waits(kept, one.id, till);
      if (till.may === null) return waits(kept, one.id, UNREAD);
      if ((dec(one.amount) ?? ZERO) > till.may) return ends(kept, one.id, NOT_ALL);
      const text = await api().call(BANK_OWN_MOVES_MESSAGE, outOf(one));
      if (!text.ok) return waits(kept, one.id, said(text));
      const signed = await acting().sign({ kind: 'message', message: text.data.message }, leftOf(one));
      if (leftOf(one)?.aborted) return ends(kept, one.id, LEFT);
      if (signed.status !== 'signed') {
        if (signed.status === 'failed')
          return waits(kept, one.id, no('next.wallet_failed', `${sentence(signed.message)} Nothing was sent.`));
        return ends(kept, one.id, no('next.wallet_rejected', 'Rejected in your wallet. Nothing was sent.'));
      }
      kept.change(one.id, { signature: signed.signature });
    }
    // from here on it may be out
    kept.change(one.id, { is: 'going', sentAt: now(), why: null });
    handed.add(one.id);
    // it was asked for before and only had to hear once more who asks: what stops this try says nothing about that
    return askFor(kept, kept.of(one.id)!, one.sentAt !== null);
  }
  /** Asks Spending for a payment, for the first time or once more: under the same id and signature it is always the same one. `asked`: it is on its list already. */
  async function askFor(kept: Book, one: Entry, asked = false): Promise<Refusal | null> {
    const answer = await api().call(BANK_OWN_MOVES_TO_WALLET, {
      ...outOf(one),
      walletSignature: one.signature!,
      ...(one.approval ? { stepUpApprovalId: one.approval } : {}),
    });
    const code = answer.ok ? '' : (answer.code ?? '');
    if (answer.ok && answer.data.status === 'sent') {
      kept.change(one.id, { is: 'left', tx: answer.data.deliveryTx && low(answer.data.deliveryTx), why: null }, one.is);
      return null;
    }
    const unsure =
      answer.ok ||
      (!wentNowhere(answer) && (noAnswer(answer) || answer.reason === 'invalid_response' || answer.reason === 'aborted')) ||
      code === 'bank.partner_reply_lost';
    if (unsure) {
      kept.change(one.id, { is: 'asking' }, one.is);
      return null;
    }
    if (code.startsWith('bank.step_up_') && asked) {
      kept.change(one.id, { is: 'confirm', approval: null, why: 'Spending has begun it. Confirm once more, and it finishes.' }, one.is);
      return null;
    }
    if (code.startsWith('bank.step_up_')) {
      const again = no(code, 'That confirmation ran out. Confirm once more. Nothing was sent.');
      kept.change(one.id, { is: 'confirm', sentAt: null, approval: null, why: one.approval === null ? null : again.words }, one.is);
      return one.approval === null ? null : again;
    }
    const why = code === 'bank.own_move_above_free' ? NOT_ALL : said(answer);
    // it may have been taken out of Spending already, so only "less than that is there" proves that it wasn't
    if (asked && why !== NOT_ALL) {
      kept.change(one.id, { is: 'asking', why: why.words }, one.is);
      return null;
    }
    end(kept, one.id, why.words, {}, one.is);
    return why;
  }
  /** What came out of Spending goes on to trading under the same press, as soon as it lies in the wallet. */
  async function goesOn(kept: Book, id: string): Promise<Refusal | null> {
    for (let i = 0; i < 20; i += 1) {
      const one = kept.of(id)!;
      if (one.kind !== 'payout' || !one.onward || one.is !== 'left') break;
      await inWallet(kept, one);
      if (kept.of(id)!.kind === 'payout') await pause(1_000);
    }
    const one = kept.of(id)!;
    return one.kind === 'deposit' && one.is === 'sign' ? deposit(kept, one) : null;
  }
  /** A payment out of Spending that the network has. If it goes on to trading, it is a deposit from now on, and waits for the wallet. */
  async function inWallet(kept: Book, one: Entry): Promise<void> {
    if (one.tx === null || (await deps.landed(one.owner, one.door!.chainId, one.tx)).is !== 'done') return;
    if (!one.onward) return kept.change(one.id, { endedAt: now() }, 'left');
    const told = await inNow(one.owner);
    if (isRefusal(told)) return kept.change(one.id, { why: told.words }, 'left');
    const { route, network, gas, byUs } = told.facts;
    const units = toTokenUnits(one.amount, route.tokenDecimals);
    const call = units === null || route.circle ? null : (callIn(route, units, one) ?? callOf(route, units));
    const fee = byUs
      ? null
      : await (call
          ? estimateCallFee(told.read, route.chainId, { from: one.owner, ...call })
          : route.circle && circleCallFee(told.read, route.chainId));
    if (!byUs && !fee?.known) return kept.change(one.id, { why: NO_GAS_PRICE.words }, 'left');
    kept.change(
      one.id,
      {
        kind: 'deposit',
        is: 'sign',
        passed: { at: now(), tx: one.tx! },
        tx: null,
        sentAt: null,
        approval: null,
        why: null,
        network,
        takes: route.arrivalSeconds ?? null,
        door: { chainId: route.chainId, token: low(route.token), decimals: route.tokenDecimals, address: low(route.address) },
        ...(fee?.known ? { gas: gasOf(one.owner, route.chainId, gas.coin, fee.amount) } : { gas: null, by: moveIdOf(one.owner, one.id) }),
      },
      'left',
    );
    moved();
  }
  /** Out of the wallet to somebody, or into Spending. */
  async function paySomebody(kept: Book, one: Entry): Promise<Refusal | null> {
    const { chainId, token, decimals, address } = one.door!;
    const elsewhere = one.into === null ? null : await otherTill(kept, one);
    if (elsewhere) return elsewhere;
    const purses = await deps.purses(one.owner);
    if (isRefusal(purses)) return waits(kept, one.id, purses);
    const purse = purses.find((each) => each.chainId === chainId && (each.token && low(each.token)) === token);
    const read = node(one.owner, chainId);
    if (!read) return waits(kept, one.id, silent(one.owner, chainId, one.network ?? 'its network'));
    const facts = purse && payFacts(purses, purse, kept.list(), null, now());
    if (!facts) return waits(kept, one.id, WALLET_UNREAD);
    if ((dec(one.amount) ?? ZERO) > facts.may) return ends(kept, one.id, no('next.not_enough', STOPS.not_enough));
    if (one.by !== null) return handIn(kept, one);
    const call = { chainId, ...callOf({ token, address }, toTokenUnits(one.signed, decimals)!) };
    // of its own coin twice the fee was kept back, and a network that got dearer than that is stopped in any case
    return goes(kept, one, call, read, (fee) =>
      token !== null && fee.known && (dec(fee.amount) ?? ZERO) > facts.gas.has ? no('next.gas_short', STOPS.gas_short) : null,
    );
  }
  const road = { now, end, handed, moved, stays: deps.stays, ours: deps.ours };
  /** Signed by the wallet and sent by our service. */
  async function handIn(kept: Book, one: Entry): Promise<Refusal | null> {
    const by = await deps.byUs?.load();
    if (by) return by(road).pays(kept, one, leftOf(one));
    return waits(kept, one.id, no('next.pay_away', 'This page couldn’t load what sends it. Nothing was sent. Try again.'));
  }
  /** The last look and the payment itself, under the number that the network expects next. */
  async function goes(
    kept: Book,
    one: Entry,
    call: Call,
    read: Node,
    stops: (fee: Awaited<ReturnType<typeof estimateCallFee>>) => Refusal | null,
  ): Promise<Refusal | null> {
    const { gas } = one;
    const { chainId, ...asked } = call;
    if (deps.onlyByUs?.(one.owner, chainId)) return ends(kept, one.id, no('next.changed', LOOK_AGAIN));
    const [fee, count] = await Promise.all([estimateCallFee(read, chainId, { from: one.owner, ...asked }), deps.next(one.owner, chainId)]);
    const stop = stops(fee);
    if (stop) return ends(kept, one.id, stop);
    if (!fee.known) return waits(kept, one.id, NO_GAS_PRICE);
    if (count === null) return waits(kept, one.id, WALLET_UNREAD);
    if ((dec(fee.amount) ?? ZERO) > 2n * (dec(gas!.fee) ?? ZERO))
      return ends(
        kept,
        one.id,
        no('next.changed', `The network’s fee went up to about ${roughly(fee.amount)} ${gas!.coin}. ${LOOK_AGAIN}`),
      );
    if (leftOf(one)?.aborted) return ends(kept, one.id, LEFT);
    // a wallet signs and sends in one go: from here on it may be out
    kept.change(one.id, { is: 'going', count, sentAt: now(), why: null, call });
    handed.add(one.id);
    const how = gas!.most === undefined ? undefined : { ceiling: inWei(gas!.most, chainId) };
    const sent = await deps.pay(call, one.owner, count, how).catch((): Paid => ({ is: 'lost' }));
    // A wallet that they brought can have given it another number. Until the network shows which, nothing is said about it from the one it was asked to give.
    if (sent.is === 'sent') kept.change(one.id, { is: 'left', tx: low(sent.hash), ...(deps.ours(one.owner) ? {} : { count: null }) });
    else if (sent.is === 'lost') kept.change(one.id, { is: 'asking', why: sent.words ?? null });
    else {
      handed.delete(one.id);
      const turned = no(sent.refused, sent.words);
      // One that can't be confirmed in this app is paid in the browser, so none may wait here to be sent once more.
      const rejected = ['next.wallet_rejected', 'wallet.passkey', 'wallet.refused', 'wallet.no_passkeys'].includes(sent.refused);
      if (rejected && one.passed === null) {
        end(kept, one.id, sent.words, { sentAt: null, count: null });
        return turned;
      }
      if (sent.refused === 'wallet.twice' && one.passed === null) {
        // Confirming this one again would pay twice as soon as the first is in. So it is over, and whoever wants another one is asked with a review of its own.
        const words =
          sent.at === undefined ? sent.words : sent.words.replace('exactly this before', `exactly this at ${clockTime(sent.at)}`);
        end(kept, one.id, words, { sentAt: sent.at ?? now(), count: null, ended: 'not known', doubt: true });
        return turned;
      }
      kept.change(one.id, { is: 'sign', sentAt: null, count: null, why: sent.words });
      return turned;
    }
    return null;
  }

  // ---------------------------------------------------------------- what a move still needs from the person

  const reply = (id: string, answer: Reply): Promise<{ ok: true } | Refused> => press((gone) => replied(id, answer, gone));
  async function replied(id: string, answer: Reply, left: AbortSignal | undefined): Promise<{ ok: true } | Refused> {
    const { owner } = acting();
    if (!owner) return NO_WALLET;
    try {
      const turn = await alone(
        owner,
        async (): Promise<Refusal | null> => {
          const kept = book(owner);
          const one = kept.of(id);
          if (one && typeof answer === 'object' && 'raise' in answer) return dearer.raises(kept, one, answer.raise);
          if (!one || (one.is !== 'confirm' && one.is !== 'sign')) return NOT_HERE;
          const stop = answer === 'stop' || (typeof answer === 'object' && 'signature' in answer && answer.signature === 'no');
          if (stop && begun(one))
            return no('next.begun', 'Spending has begun it, so it can’t be stopped. Confirm once more, and it finishes.');
          if (stop) {
            end(kept, id, null);
            // our service forgets it too, so it can't be signed later from anywhere
            if (one.nonce !== null) await api().call(VENUE_ACTION_SETTLE, { actionKey: one.key });
            return null;
          }
          const code = typeof answer === 'object' && 'code' in answer ? answer.code.replace(/\s/g, '') : null;
          if (one.is === 'confirm' && one.code && code === null) return no('next.code_first', 'Type the code from your authenticator app.');
          const gone = one.passed === null ? left : undefined,
            refused = await gateOf(one, null, gone);
          // Nothing of it was signed by this press, so it stands where it stood.
          if (gone?.aborted) return LEFT;
          return refused ?? carried(kept, id, code === null ? { passkey: true } : { totpCode: code }, gone);
        },
        true,
      );
      moved();
      return turn === null ? BUSY : (turn.done ?? { ok: true });
    } catch (error) {
      // it is out: the move itself tells how far it is
      if (handed.has(id)) return { ok: true };
      if (memoryFails(error)) return NO_MEMORY;
      throw error;
    }
  }

  // ---------------------------------------------------------------- finding out

  let looking: Promise<void> | null = null;
  const askedAbout = new Set<string>();
  /** What became of everything that is out. Nothing here sends anew: it asks, and writes down what it hears. */
  const look = (): Promise<void> => (looking ??= lookNow().finally(() => (looking = null)));
  async function lookNow(): Promise<void> {
    const { owner } = acting();
    if (!owner) return;
    const kept = book(owner);
    const out = (one: Entry) => open(one) || (one.is === 'left' && one.endedAt === null && (!toWallet(one) || !askedAbout.has(one.id)));
    if (!(kept.read() ?? []).some(out)) return;
    // whoever sends holds the lock. If nobody does and one is still going, the page went away in the middle of it
    if (kept.list().some((one) => one.is === 'going'))
      await alone(
        owner,
        () => {
          for (const one of kept.list()) if (one.is === 'going') kept.change(one.id, { is: 'asking' }, 'going');
          return Promise.resolve();
        },
        false,
      );
    const rows = kept.list();
    const asking = rows.filter((one) => one.is === 'asking');
    const paid = rows.some((one) => one.kind === 'withdraw' && out(one)) ? await listed(owner) : [];
    if (!('refused' in paid)) {
      for (const one of asking) if (one.kind === 'withdraw') await findWithdrawal(kept, one, paid);
      for (const one of rows) if (toWallet(one) && one.is === 'left' && out(one)) wroteArrival(kept, one, paid);
    }
    const taken = asking.some((one) => one.kind === 'payout') ? await api().call(BANK_OWN_MOVES_LIST, { limit: 100 }) : null;
    if (taken?.ok) for (const one of asking) if (one.kind === 'payout') await findPayout(kept, one, taken.data);
    const filling = rows.filter((one) => one.into !== null && one.is === 'left' && out(one));
    if (filling.length > 0) {
      const credits = await deps.credits();
      for (const one of filling)
        await reaches(
          kept,
          one,
          (one.tx ?? (!('refused' in paid) && paid.find((each) => each.nonce === one.nonce)?.txHash)) || null,
          credits,
        );
    }
    for (const one of rows) if (one.kind === 'payout' && one.is === 'left' && out(one)) await inWallet(kept, one);
    for (const one of rows)
      if (one.by !== null && out(one) && one.is !== 'going') await (await deps.byUs?.load())?.(road).looks(kept, one);
      else if ((one.kind === 'send' || one.kind === 'fill') && out(one) && one.is !== 'going')
        if (one.is === 'asking') await findPaid(kept, one);
        else if (one.kind === 'send') await mined(kept, one, []);
    const coming = rows.filter((one) => one.kind === 'deposit' && one.by === null && out(one) && one.is !== 'going');
    if (coming.length > 0) {
      const seen = await account().deposits(owner);
      for (const one of coming)
        if (one.is === 'asking') {
          if (seen.ok) await findDeposit(kept, one, seen.data.value);
        } else await mined(kept, one, seen.ok ? seen.data.value : []);
    }
  }
  /**
   * Once it arrived it stays arrived: until the list is read again, the next page would call it on its way. One that isn't there after an
   * hour is asked about once on each page, not every few seconds.
   */
  function wroteArrival(kept: Book, one: Entry, list: readonly Listed[]): void {
    const row = ofAccount(one, accountStanding(one.owner)) ? list.find((each) => each.nonce === one.nonce) : undefined;
    const at = row?.arrivedAt ? Date.parse(row.arrivedAt) : now();
    if (row?.status === 'done') {
      if (one.nonce) rememberPayday(one, one.nonce);
      kept.change(one.id, { endedAt: at }, 'left');
    } else if (row?.status === 'failed' || now() - (one.sentAt ?? one.at) > OLD_MS) askedAbout.add(one.id);
  }
  /** Our service lists every withdrawal it sent, with what the exchange shows of it. What isn't on that list, it says for good. */
  async function findWithdrawal(kept: Book, one: Entry, list: readonly Listed[]): Promise<void> {
    const row = list.find((each) => each.nonce === one.nonce);
    if (row && !row.unanswered) {
      if (row.status === 'failed')
        end(kept, one.id, 'The exchange didn’t pay it out. The money is in your trading account.', { back: true }, 'asking');
      else kept.change(one.id, { is: 'left' }, 'asking');
      return moved();
    }
    const answer = await api().call(VENUE_ACTION_SETTLE, { actionKey: one.key });
    if (!answer.ok) return;
    const { state, detail } = answer.data;
    if (state === 'accepted') kept.change(one.id, { is: 'left' }, 'asking');
    else if (state === 'refused') end(kept, one.id, `${sentence(detail ?? '')} Nothing was sent.`, {}, 'asking');
    else if (state === 'never_sent') end(kept, one.id, 'It was never sent. The money is in your trading account.', {}, 'asking');
    else if (state === 'elsewhere')
      end(
        kept,
        one.id,
        'It was requested at an exchange we no longer trade on. Its outcome can’t be checked.',
        { ended: 'not known', doubt: true },
        'asking',
      );
    // `lapsed` is worked out from orders and says nothing about money: the list above tells when a withdrawal can't arrive any more
    else return;
    moved();
  }
  /** Spending writes a payment down before it makes it. What isn't on its list after a while never got there. */
  async function findPayout(kept: Book, one: Entry, list: readonly { id: string; status: string; deliveryTx: string | null }[]) {
    const row = list.find((each) => each.id === one.key);
    if (row?.status === 'sent') kept.change(one.id, { is: 'left', tx: row.deliveryTx && low(row.deliveryTx), why: null }, 'asking');
    // begun and not finished: the same asked for again finishes it, and pays nothing twice
    else if (row) await askFor(kept, one, true);
    else if (now() - (one.sentAt ?? one.at) >= NEVER_MS) end(kept, one.id, 'It was never sent. The money is in Spending.', {}, 'asking');
    else return;
    moved();
  }
  /** A payment into Spending is there once Spending lets it be spent. */
  async function reaches(kept: Book, one: Entry, tx: string | null, credits: readonly Credit[] | null): Promise<void> {
    if (tx === null) return;
    const come = credits?.find((each) => low(each.txHash) === low(tx));
    if (come?.status === 'available') {
      kept.change(one.id, { endedAt: now(), passed: one.passed ?? { at: now(), tx: low(tx) } }, 'left');
      return moved();
    }
    const till = glance.till();
    if ('why' in till) return;
    const fate = one.kind === 'fill' ? await fateNow(one) : await deps.landed(one.owner, till.door.chainId, tx);
    if (one.kind === 'fill' && fate) {
      if (endsAs(kept, one, fate)) return;
      counted(kept, one, fate);
      const why = await slow(one, fate);
      if (why !== null) {
        kept.change(one.id, { is: 'asking', why }, 'left');
        return moved();
      }
    }
    if (fate?.is !== 'done') return;
    if (one.passed === null) {
      kept.change(one.id, { passed: { at: now(), tx: low(tx) } }, 'left');
      moved();
    }
    // a bank that has started again lists only what came since, and holds the rest already
    if (credits === null || come || fate.block === null) return;
    const head = await node(one.owner, till.door.chainId)?.('eth_blockNumber', []).catch(() => null);
    if (typeof head === 'string' && Number(BigInt(head)) - fate.block > 3 * till.door.blocks) {
      kept.change(one.id, { endedAt: now() }, 'left');
      moved();
    }
  }
  const findDeposit = (kept: Book, one: Entry, seen: readonly VenueDeposit[]) =>
    found(
      kept,
      one,
      // over Circle the exchange names it by a transaction of its own network, and only the wallet's network knows this one
      one.until !== null
        ? []
        : seen.flatMap((each) => (same(each.amount, one.amount) ? [{ hash: low(each.txHash), at: Date.parse(each.seenAt) }] : [])),
    );
  async function findPaid(kept: Book, one: Entry): Promise<void> {
    const { chainId, token, decimals, address } = one.door!;
    const units = toTokenUnits(one.signed, decimals);
    const seen = await deps.passed(one.owner, chainId);
    const fits = (seen ?? []).filter((each) => each.to === address && each.token === token && each.units === units);
    return found(
      kept,
      one,
      fits.map(({ hash, at }) => ({ hash: low(hash), at })),
    );
  }
  const askedAt = new Map<string, number>();
  /** What became of a payment out of the wallet. Null: it isn't time to ask that yet, or it isn't written down what was asked for. */
  async function fateNow(one: Entry): Promise<Fate | null> {
    const due = now() - (askedAt.get(one.id) ?? -Infinity) >= ASK_MS;
    if (one.call === null) return one.tx === null ? null : deps.landed(one.owner, one.door!.chainId, one.tx);
    if (one.tx === null && !due) return null;
    if (due) askedAt.set(one.id, now());
    return deps.became(one.call, one.owner, { nonce: one.count, hash: one.tx, soon: !due }).catch(() => null);
  }
  /** Ends it where it can't go through any more, or where it went through as another row. Nothing else says that the money is in the wallet. */
  function endsAs(kept: Book, one: Entry, fate: Fate): boolean {
    const { is } = one;
    if (fate.is === 'turned down' && is === 'left')
      end(kept, one.id, TURNED_DOWN, { back: true, ended: 'turned down', tx: low(fate.hash) }, is);
    else if (fate.is === 'never') end(kept, one.id, NEVER_LEFT, { ended: 'never' }, is);
    else if (fate.is === 'replaced') end(kept, one.id, REPLACED, { ended: 'replaced' }, is);
    else if (fate.is === 'unseen' && now() - (one.sentAt ?? one.at) >= WALLET_MS)
      end(kept, one.id, UNSEEN, { ended: 'unseen', doubt: true }, is);
    else return false;
    moved();
    return true;
  }
  /** The number that it really has, and only by that one is found out what becomes of it. */
  function counted(kept: Book, one: Entry, fate: Fate): void {
    if (fate.is === 'waits' && fate.nonce !== undefined && fate.nonce !== one.count) kept.change(one.id, { count: fate.nonce }, one.is);
  }
  /** A payment out of the wallet whose answer was lost. `seen`: those that fit it, as a list of the network tells them. */
  async function found(kept: Book, one: Entry, seen: readonly { readonly hash: string; readonly at: number }[]): Promise<void> {
    const taken = new Set(kept.list().flatMap((each) => (each.id === one.id ? [] : (each.tx ?? []))));
    const since = one.sentAt ?? one.at;
    const it = deps.ours(one.owner) ? undefined : seen.find((each) => !taken.has(each.hash) && each.at >= since - 60_000);
    const fate: Fate | null = it ? { is: 'waits', hash: it.hash, words: null } : await fateNow(one);
    if (fate === null) {
      // From before it was written down what the wallet was asked for. By now nobody can look that up.
      if (one.call === null && now() - since >= UNSEEN_MS) {
        end(kept, one.id, NOBODY_KNOWS, { ended: 'not known', doubt: true }, 'asking');
        moved();
      }
      return;
    }
    // Its own hash says nothing new, unless the network shows it again.
    const isOld = fate.is === 'waits' && fate.nonce === undefined && fate.hash !== null && low(fate.hash) === one.tx;
    const hash = 'hash' in fate && fate.hash !== null && !isOld ? low(fate.hash) : null;
    counted(kept, one, fate);
    // the same payment, pressed once more since: both have one number, so it went out once
    if (hash !== null && taken.has(hash)) end(kept, one.id, WENT_ONCE, { tx: hash, ended: 'once' }, 'asking');
    else if (hash !== null) kept.change(one.id, { is: 'left', tx: hash, why: null }, 'asking');
    else if (fate.is !== 'waits') return void endsAs(kept, one, fate);
    else {
      if (await dearer.looks(kept, one, fate)) moved();
      const why = fate.words ?? (await slow(one, fate));
      return why === null || why === one.why ? undefined : kept.change(one.id, { why }, 'asking');
    }
    moved();
  }
  /**
   * What the person hears of one that the network doesn't show for longer than anybody waits. Only of the wallet's next number it is true that whatever goes out
   * next takes its place. Null: it isn't time for that yet, or nobody could say.
   */
  async function slow(one: Entry, fate: Fate): Promise<string | null> {
    if (fate.is !== 'waits' || !fate.again || fate.until === undefined || fate.until > now()) return null;
    const next = await deps.next(one.owner, one.door!.chainId).catch(() => null);
    return next === null ? null : next === one.count ? SLOW : BEHIND;
  }
  async function mined(kept: Book, one: Entry, seen: readonly VenueDeposit[]): Promise<void> {
    if (seen.some((each) => low(each.txHash) === one.tx)) return kept.change(one.id, { endedAt: now() }, 'left');
    const fate = await fateNow(one);
    if (!fate || endsAs(kept, one, fate)) return;
    // Their wallet may have sent it anew by itself, and then it is there under another hash.
    const hash = 'hash' in fate && fate.hash !== null ? low(fate.hash) : one.tx;
    counted(kept, one, fate);
    if (await dearer.looks(kept, one, fate)) moved();
    const why = await slow(one, fate);
    // To somebody it has arrived only once nothing takes its block back any more. A deposit is called so by the exchange.
    const isShallow =
      one.kind === 'send' && fate.is === 'done' && !(hash !== null && (await deps.stays(one.owner, one.door!.chainId, hash)));
    if (isShallow && one.passed !== null && hash === one.tx) return;
    if (isShallow) kept.change(one.id, { tx: hash, passed: { at: now(), tx: hash ?? '' } }, 'left');
    else if (fate.is === 'done') kept.change(one.id, { tx: hash, endedAt: now() }, 'left');
    // Only the network's own word that it is in no block any more. No answer changes nothing.
    else if (one.kind === 'send' && one.passed !== null && fate.is === 'waits' && (fate.again || fate.isDown || fate.nonce !== undefined))
      kept.change(one.id, { tx: hash, passed: null }, 'left');
    else if (why !== null) kept.change(one.id, { is: 'asking', why }, 'left');
    else if (hash !== one.tx) kept.change(one.id, { tx: hash }, 'left');
    else if (one.call !== null && one.count === null && !('nonce' in fate) && now() - (one.sentAt ?? one.at) >= UNSEEN_MS)
      end(kept, one.id, NOBODY_KNOWS, { ended: 'not known', doubt: true }, 'left');
    else return;
    moved();
  }

  return {
    preview,
    review,
    send,
    reply,
    look,
    start(): () => void {
      const every = setInterval(() => void look().catch(() => undefined), LOOK_MS);
      void look().catch(() => undefined);
      return () => clearInterval(every);
    },
  };
}
