/**
 * The one road money takes between trading and the wallet, and out to somebody. A person sees it once (`review`), confirms once (`send`), and it goes out
 * once: what they confirmed is written down under a key of its own before anything leaves, everything later happens under that same key,
 * and an answer that got lost is looked up and never sent again. Right before it leaves, the exchange is asked once more: what costs
 * more or can no longer leave is stopped, and the person looks again.
 */
import { coinName } from '@intafaced/contracts/coin-name';
import type { VenueDeposit, VenueListedWithdrawal } from '@intafaced/contracts/protocol-venue-account';
import { VENUE_ACTION_SETTLE } from '@intafaced/contracts/trade-venue-action-procedures';
import type { VenueWithdrawalAsset } from '@intafaced/contracts/trade-venue-door';
import { add, compare, dec, str, sub, sumOf, ZERO, type Scaled } from '../../../../data/decimal';
import type { confirmWithStepUp } from '../../../../features/account/plain';
import { defaultWay, withdrawWays, WAY_CHANGED } from '../../../../features/money/move/move-flow';
import {
  checkDeposit,
  estimateCallFee,
  gasToken,
  readNonce,
  readWalletFunds,
  type DepositStop,
} from '../../../../features/protocol/embedded-wallet/venue-deposit';
import { parseReceipt } from '../../../../features/protocol/wallet/receipt';
import { signingGate, type SigningGate } from '../../../../features/protocol/wallet/signing-gate';
import {
  createProtocolApi,
  depositCoin,
  toTokenUnits,
  type createVenueAccountApi,
  type VenueDepositRoute,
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
import type { ApiClient, ApiResult } from '../../../../shared/api';
import type { Dec, Refused } from '../../../plug';
import type { MoneyDraft, MoneyGiven, MoneyOutcome, MoneyPreview, MoneyReviewed, Must, Place, Reply } from '../../../plug/money';
import { refusedAs, shown, type Refusal } from '../../orders/words';
import { BookUnread, open, type Book, type Entry } from './book';
import { AGAIN, callOf, mustOf, ownCoin, purseFor, readTo, short, undone, type Known, type Purse, type ToSomebody } from './person';
import {
  about,
  costOf,
  many,
  nameOf,
  notHere,
  previewOf,
  stays,
  stopped,
  wayIn,
  wayOut,
  wayTo,
  type InFacts,
  type OutFacts,
  type PayFacts,
} from './ways';

/** The figures of a review hold for a minute. After that the person looks again. */
const REVIEW_MS = 60_000;
const LOOK_MS = 4_000;
/** A press waits this long for whatever else this browser does with the same wallet's money. */
const TURN_MS = 6_000;
/** A wallet that never answered about a deposit can still be holding the question: this long nobody says that it didn't leave. */
const WALLET_MS = 10 * 60_000;
/** After this long a deposit that nobody has seen holds back nothing any more. The person is asked before the same goes out again. */
const UNSEEN_MS = 60 * 60_000;
/** For this long the same amount is asked about: somebody who came back to the page may think that the first one never went out. */
const AGAIN_MS = 15 * 60_000;

export type Node = (method: string, params: unknown[]) => Promise<unknown>;
/** `lost`: the wallet had it and never said whether it went out. */
export type Paid = { is: 'sent'; hash: string } | { is: 'lost' } | { is: 'no'; refused: string; words: string };
/** What the wallet is asked to send, and on which network. */
export type Call = ReturnType<typeof callOf> & { readonly chainId: number };
export type Pay = (call: Call, owner: string, count: number) => Promise<Paid>;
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

export interface SendingDeps {
  readonly api: () => ApiClient;
  readonly acting: () => Acting;
  readonly status: () => VenueUp | null;
  readonly summary: VenueApi['accountSummary'];
  readonly account: () => Pick<ReturnType<typeof createVenueAccountApi>, 'status' | 'withdrawalTerms' | 'withdrawals' | 'deposits'>;
  /** Our service says whether this wallet may move money now: its connection, and the checks every deposit and withdrawal has to pass. */
  readonly allowed: (owner: string, action: 'withdraw' | 'deposit') => Promise<ApiResult<unknown>>;
  readonly confirm: typeof confirmWithStepUp;
  /** Who answers for a network, for the wallet that is open here. Null: nobody can. */
  readonly node: (owner: string, chainId: number) => Node | null;
  /** Has the wallet sign and send a deposit under the number the network expects next. */
  readonly pay: Pay;
  readonly hides: (chainId: number) => boolean;
  /** The coins in the wallet whose contract is known for sure, on every network it is used on. */
  readonly purses: (owner: string) => Promise<readonly Purse[] | Refusal>;
  readonly known: () => Promise<Known>;
  /** Whether a contract stands at an address. Null: nobody here can say. */
  readonly contract: (chainId: number, address: string) => Promise<boolean | null>;
  /** Whether this person is verified as far as sending out of trading asks. Null: that couldn't be read. */
  readonly verified: () => Promise<boolean | null>;
  /** What left this wallet on a network. Null: nobody here lists that network. */
  readonly passed: (owner: string, chainId: number) => Promise<readonly Passed[] | null>;
  /** What a screen shows before anybody presses: what is known this moment, or why it isn't. */
  readonly glance: {
    readonly out: () => OutFacts | Why;
    readonly in: () => InFacts | Why;
    readonly purses: () => readonly Purse[] | Why;
    /** What lies in the wallet under a dollar's name and isn't one that the exchange takes. */
    readonly others: () => readonly { readonly asset: string; readonly amount: Dec }[];
    readonly verified: () => boolean | null;
    readonly places: () => readonly Place[] | null;
  };
  /** Something of ours may have changed the account: what is on the screen is read again. */
  readonly moved: () => void;
  readonly book: (owner: string) => Book;
  readonly locks?: Pick<LockManager, 'request'>;
  /** What tells this page from every other: two tabs that review in the same moment never name two moves the same. */
  readonly page?: string;
  readonly now?: () => number;
}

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
const refusal = ({ refused: code, words }: Refusal): MoneyOutcome => ({ result: 'refused', code, words });
/** This road has a book of its own. An order never takes it. */
const NOT_AN_ORDER = noOrders('An order doesn’t leave from here. Nothing was sent.');
const NO_WALLET = no('next.no_wallet', 'Open your wallet first: it signs. Nothing was sent.');
const NO_MEMORY = no('next.no_memory', 'This browser can’t keep what it sends, so money could leave twice. Nothing was sent.');
const BUSY = no('next.busy', 'This is being sent in another tab. Look there first.');
const NOT_HERE = no('next.not_here', 'This move isn’t waiting for anything.');
const PLAY = no('next.practice', 'This is play money. It can’t leave, and real money can’t come in here.');
const UNREAD = no('next.unread', 'Still reading the exchange. Try again in a moment.');
const HELD = no('next.held', 'The same move has no answer yet. Until we know what became of it, it doesn’t go out a second time.');
const NO_DOOR = no('next.no_route', 'The exchange takes no money from a wallet right now.');
const WALLET_UNREAD = no('next.unread', 'Your wallet couldn’t be read. Nothing left. Try again in a moment.');
const NO_LIMIT = no('next.unread', 'The exchange doesn’t say how much may leave, so nothing can leave right now.');
export const UNVERIFIED = no('next.unverified', 'Until your identity is verified, money leaves trading only to your own wallet.');
const NO_GAS_PRICE = no('next.fee_unknown', 'The network doesn’t say what it takes right now. Nothing left. Try again in a moment.');
export const UNANSWERED = 'We didn’t hear back. We are asking the exchange, and nothing sends it again.';
const LOOK_AGAIN = 'Look again. Nothing left.';

/** What an answer of our own services says to a person: their code in front of the sentence is for us. */
const said = (answer: Parameters<typeof refusedAs>[0]): Refusal =>
  refusedAs({ ...answer, message: answer.message.replace(/^[a-z_]+\.[a-z_.]+:\s*/, '') });
const isRefusal = (one: object): one is Refusal => 'refused' in one;
const same = (a: Dec, b: Dec): boolean => compare(dec(a) ?? ZERO, dec(b) ?? ZERO) === 0;
const low = (one: string) => one.toLowerCase();
/** Whether a move still waits for the person, went out (also when it came back since), or never left. */
const stage = (one: Entry) => (one.is === 'confirm' || one.is === 'sign' ? 'waits' : one.is === 'over' && !one.back ? 'nothing' : 'out');
const sentence = (words: string): string => {
  const text = words.trim();
  if (!text) return 'The exchange didn’t take it.';
  const first = text[0]!.toUpperCase() + text.slice(1);
  return /[.!?]$/.test(first) ? first : `${first}.`;
};
const ago = (ms: number): string => (ms < 90_000 ? 'a minute ago' : `${Math.round(ms / 60_000)} minutes ago`);
/** Three digits that count, rounded up. */
function roughUp(amount: Scaled): Dec {
  const step = 10n ** BigInt(Math.max(0, amount.toString().length - 3));
  return str(((amount + step - 1n) / step) * step);
}
/** A network's fee as a person reads it. */
export const roughly = (value: Dec): string => shown(roughUp(dec(value) ?? ZERO));
/** What a network counts in its smallest pieces. */
const ofUnits = (units: bigint, decimals: number): Scaled => units * 10n ** BigInt(18 - decimals);
const elsewhereNow = (network: string): Refusal =>
  no('next.other_network', `Your wallet is on another network. Switch it to ${network} first. Nothing left.`);
/** Why our service lets this person send nothing. */
const GATES: Readonly<Record<Extract<SigningGate, { kind: 'refused' }>['key'], Refusal>> = {
  permitRefused_region: no('next.region', 'Sending isn’t offered where you are. Nothing was sent.'),
  permitRefused_representation_unset: no(
    'next.terms_unset',
    'The text you agree to before you send isn’t published, so nothing can be sent.',
  ),
  permitRefused_representation_unavailable: no(
    'next.terms_unread',
    'We couldn’t check whether you agreed to the text that comes before sending. Nothing was sent. Try again in a moment.',
  ),
};
const STOPS: Readonly<Record<DepositStop['kind'], string>> = {
  amount: 'This amount can’t be sent. Nothing left.',
  below_minimum: 'The exchange never credits so little. Nothing left.',
  balance_unknown: 'Your wallet couldn’t be read. Nothing left. Try again in a moment.',
  not_enough: 'Your wallet holds less than that. Nothing left.',
  no_gas: 'Your wallet has nothing to pay the network with. Nothing left.',
  gas_short: 'Your wallet has too little to pay the network. Nothing left.',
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

type Listed = Pick<VenueListedWithdrawal, 'nonce' | 'amount' | 'destination' | 'status' | 'fee' | 'unanswered' | 'askedAt'>;
/** Withdrawals that our service sent and nobody answered for, and that this browser never wrote down: another device did them. */
const strangers = (rows: readonly Entry[], list: readonly Listed[]): Listed[] =>
  list.filter((one) => one.unanswered && !rows.some((row) => row.nonce === one.nonce));
/** What has no answer yet counts as gone. */
export function gone(
  from: 'trading' | { readonly chainId: number; readonly token: string | null },
  rows: readonly Entry[],
  list: readonly Listed[],
  now: number,
): Scaled {
  const own = rows.filter((one) =>
    from === 'trading'
      ? one.kind === 'withdraw' && open(one)
      : // a wallet still shows what it sent until the network has it
        one.door?.chainId === from.chainId &&
        one.door.token === (from.token && low(from.token)) &&
        (open(one) || (one.is === 'left' && one.endedAt === null)) &&
        now - (one.sentAt ?? one.at) < UNSEEN_MS,
  );
  const others = from === 'trading' ? strangers(rows, list) : [];
  return [
    ...own.map((one) => dec(one.amount) ?? ZERO),
    ...others.map((one) => add(dec(one.amount) ?? ZERO, one.fee.known ? (dec(one.fee.value) ?? ZERO) : ZERO)),
  ].reduce(add, ZERO);
}
export function outFacts(
  summary: Extract<Awaited<ReturnType<VenueApi['accountSummary']>>, { ok: true }>['data']['value'],
  terms: VenueWithdrawalTerms,
  { waits, exchange, hides }: { waits: Scaled; exchange: string; hides: (chainId: number) => boolean },
): OutFacts | null {
  const may = dec(summary.withdrawable);
  if (may === null) return null;
  const ways = withdrawWays(terms);
  const way = defaultWay(ways, hides);
  return {
    coin: coinName(summary.asset),
    exchange,
    may: sub(may, waits),
    way,
    first: way.id === ways[0]!.id,
    hidden: way.chainId !== null && hides(way.chainId),
    held: (dec(summary.usedMargin) ?? ZERO) > ZERO,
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
export function networkOf({ chainId, network }: Pick<VenueDepositRoute, 'chainId' | 'network'>): string {
  return nameOf(chainId, network ?? null) ?? `network ${chainId}`;
}

export function createSending(deps: SendingDeps) {
  const { api, acting, status, account, glance, moved, book, node, now = Date.now, page = PAGE } = deps;
  const locks = deps.locks ?? navigator.locks;
  const made = new WeakMap<MoneyReviewed, Made>();
  const lastSeen = new Map<string, MoneyPreview>();
  /** What this page handed to the exchange or the wallet. From then on nobody may say that nothing left, also when it can't be written down. */
  const handed = new Set<string>();
  let reviews = 0;

  /** One thing at a time for one wallet, over all tabs. Null: somebody else is at it. */
  async function alone<T>(owner: string, work: () => Promise<T>, waits: boolean): Promise<{ done: T } | null> {
    const name = `if.next.money.${owner}`;
    if (!waits) return locks.request(name, { ifAvailable: true }, async (lock) => (lock ? { done: await work() } : null));
    const over = new AbortController();
    let mine = false;
    const timer = setTimeout(() => over.abort(), TURN_MS);
    try {
      return await locks.request(name, { signal: over.signal }, async () => {
        mine = true;
        clearTimeout(timer);
        return { done: await work() };
      });
    } catch (error) {
      if (over.signal.aborted && !mine) return null;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }
  const exchange = () => status()?.venue.displayName ?? 'The exchange';

  // ---------------------------------------------------------------- the preview

  function preview(draft: MoneyDraft): MoneyPreview {
    const elsewhere = notHere(draft);
    if (elsewhere) return elsewhere;
    if (draft.do === 'send') return previewTo(draft);
    if (stays(status())) return stopped('account', PLAY.words);
    const out = draft.from === 'trading' ? glance.out() : null;
    const into = out === null ? glance.in() : null;
    if (out) return 'why' in out ? stopped('account', out.why) : previewOf(draft, wayOut(out), { places: glance.places(), held: out.held });
    return 'why' in into! ? stopped('account', into.why) : previewOf(draft, wayIn(into!), { places: glance.places() });
  }

  /** What is wrong with the address stands beside what is wrong with the amount: neither hides the other. */
  function previewTo(draft: ToSomebody): MoneyPreview {
    const to = readTo(draft.to, acting().owner);
    const view = draft.from === 'trading' ? outTo(draft) : payTo(draft);
    return 'words' in to ? { ...view, problems: [{ field: 'to', words: to.words, weight: 'stops' }, ...view.problems] } : view;
  }
  function outTo(draft: ToSomebody): MoneyPreview {
    if (stays(status())) return stopped('account', PLAY.words);
    if (glance.verified() === false) return stopped('account', UNVERIFIED.words);
    const out = glance.out();
    return 'why' in out ? stopped('account', out.why) : previewOf(draft, wayOut(out, true), { places: glance.places(), held: out.held });
  }
  function payTo(draft: ToSomebody): MoneyPreview {
    const purses = glance.purses();
    if ('why' in purses) return stopped('account', purses.why);
    const purse = purseFor(purses, draft.asset, draft.amount);
    if (!purse) return stopped('asset', noPurse(purses, draft.asset));
    const { owner } = acting();
    // what the network keeps is asked at the review, for this very payment
    const facts = payFacts(purses, purse, (owner && book(owner).read()) || [], ZERO, now());
    return facts
      ? previewOf(draft, wayTo(facts), { places: glance.places(), decimals: facts.decimals })
      : stopped('account', WALLET_UNREAD.words);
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
  ): Promise<{ facts: OutFacts; list: readonly Listed[]; asset: VenueWithdrawalAsset; terms: VenueWithdrawalTerms } | Refusal> {
    const sum = await deps.summary(owner);
    if (!sum.ok) return said(sum);
    const { asset } = sum.data.value;
    const [cost, list] = await Promise.all([account().withdrawalTerms(owner, asset), listed(owner)]);
    if (!cost.ok) return said(cost);
    if ('refused' in list) return list;
    const waits = gone('trading', book(owner).list(), list, now());
    const facts = outFacts(sum.data.value, cost.data.value, { waits, exchange: exchange(), hides: deps.hides });
    return facts ? { facts, list, asset, terms: cost.data.value } : NO_LIMIT;
  }
  async function inNow(
    owner: string,
  ): Promise<{ facts: InFacts; funds: Awaited<ReturnType<typeof readWalletFunds>>; read: Node } | Refusal> {
    const up = await account().status();
    if (!up.ok) return said(up);
    const route = up.data.enabled && up.data.available ? (up.data.deposit ?? null) : null;
    if (!route) return NO_DOOR;
    const network = networkOf(route);
    const read = node(owner, route.chainId);
    if (!read) return elsewhereNow(network);
    const funds = await readWalletFunds(read, route, owner);
    if (!funds.token.known || !funds.gas.known) return WALLET_UNREAD;
    const waits = gone(route, book(owner).list(), [], now());
    const gas = { coin: gasToken(route.chainId).symbol, has: dec(funds.gas.amount) ?? ZERO };
    const may = sub(dec(funds.token.amount) ?? ZERO, waits);
    return { facts: { coin: depositCoin(route), exchange: exchange(), route, network, may, gas }, funds, read };
  }

  // ---------------------------------------------------------------- the review

  /** The same amount, sent this way a moment ago: from here, or as the exchange lists it. */
  function twinOf(
    { kind, to, amount, signed }: Pick<Entry, 'kind' | 'to' | 'amount' | 'signed'>,
    rows: readonly Entry[],
    list: readonly { at: number; amount: Dec }[],
  ) {
    const at = now();
    const own = rows.find(
      (one) =>
        one.kind === kind &&
        one.to === to &&
        same(one.amount, amount) &&
        (one.is === 'left' || one.is === 'asking' || one.doubt) &&
        (one.is === 'asking' || at - (one.sentAt ?? one.at) < AGAIN_MS + (one.doubt ? WALLET_MS : 0)),
    );
    if (own) return { words: own.is === 'left' ? 'already went this way' : 'got no answer', at: own.sentAt ?? own.at };
    const other = list.find((one) => same(one.amount, signed) && at - one.at < AGAIN_MS);
    return other ? { words: 'already went this way', at: other.at } : null;
  }

  async function review(draft: MoneyDraft): Promise<MoneyReviewed | Refused> {
    const elsewhere = notHere(draft);
    if (elsewhere) return no('next.stopped', elsewhere.problems[0]!.words);
    const up = status();
    if (!up) return UNREAD;
    // what lies in the wallet isn't the exchange's, and leaves it also while that one plays
    if (stays(up) && (draft.do === 'move' || draft.from === 'trading')) return PLAY;
    const { owner } = acting();
    if (!owner) return NO_WALLET;
    const rows = book(owner).read();
    if (rows === null) return NO_MEMORY;
    const to = draft.do === 'send' ? readTo(draft.to, owner) : null;
    if (to && 'words' in to) return no('next.stopped', to.words);
    const answer = await (draft.from === 'trading'
      ? reviewOut(draft, owner, rows, to?.address ?? null)
      : draft.do === 'send'
        ? reviewTo(draft, owner, rows, to!.address)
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
              words: `Once more: ${many(entry.amount, entry.coin)} ${twin.words} ${ago(now() - twin.at)}.`,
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
      owner,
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
      why: null,
      back: false,
      doubt: false,
    };
  }

  async function mustFor(address: string, coin: string, network: string | null, chainId: number | null, rows: readonly Entry[]) {
    const [known, contract] = await Promise.all([deps.known(), chainId === null ? null : deps.contract(chainId, address)]);
    const here = rows.flatMap((one) => (one.to !== null && one.is === 'left' ? [one.to] : []));
    return mustOf({ address, coin, network, contract, known: { ...known, to: [...known.to, ...here] } });
  }
  async function reviewOut(draft: MoneyDraft, owner: string, rows: readonly Entry[], to: string | null): Promise<Looked | Refusal> {
    // the service decides it again, but after the person has proven who they are: here it costs them nothing
    if (to !== null && (await deps.verified()) === false) return UNVERIFIED;
    const told = await outNow(owner);
    if (isRefusal(told)) return told;
    const { facts, list, asset } = told;
    const view = previewOf(draft, wayOut(facts, to !== null), { places: glance.places(), held: facts.held });
    const stops = stopOf(view);
    if (stops) return stops;
    const { networkFee, beside } = costOf(facts.way)!;
    const signed = str(sub(dec(view.amount)!, beside));
    if (strangers(rows, list).some((one) => same(one.amount, signed)) || heldBy(rows, 'withdraw', view.amount!, to)) return HELD;
    const entry: Entry = {
      ...blank('withdraw', owner, view, to),
      asset,
      signed,
      way: { id: facts.way.id, networkFee: str(networkFee), beside: str(beside), route: facts.way.route ?? null },
    };
    const on = view.way!.network ? ` on ${view.way!.network}` : '';
    const where = to === null ? 'in your wallet' : `at ${short(to)}`;
    return {
      shown: view,
      entry,
      ...(to === null ? {} : { must: await mustFor(to, facts.coin, view.way!.network ?? null, facts.way.chainId, rows) }),
      words:
        to === null
          ? `Take ${many(view.amount!, facts.coin)} out of trading. ${many(view.arrives!, facts.coin)} arrives in your wallet${on}${about(view.takes)}.`
          : `Send ${many(view.amount!, facts.coin)} from trading to ${to}. ${many(view.arrives!, facts.coin)} arrives there${on}${about(view.takes)}. You can’t undo it.`,
      steps: [
        'You confirm that it’s you, if you’re asked to',
        beside > ZERO
          ? `Your wallet signs for ${many(signed, facts.coin)}. ${facts.exchange} takes ${many(str(beside), facts.coin)} beside it`
          : 'Your wallet signs',
        'It leaves trading',
        `It arrives ${where}${on}`,
      ],
      twin: twinOf(
        entry,
        rows,
        list
          .filter((one) => one.status !== 'failed' && (one.destination === null || low(one.destination) === low(to ?? owner)))
          .map((one) => ({ at: Date.parse(one.askedAt), amount: one.amount })),
      ),
    };
  }
  async function reviewIn(draft: MoneyDraft, owner: string, rows: readonly Entry[]): Promise<Looked | Refusal> {
    const [told, seen] = await Promise.all([inNow(owner), account().deposits(owner)]);
    if (isRefusal(told)) return told;
    const { facts, funds, read } = told;
    const { route, coin, network } = facts;
    const view = previewOf(draft, wayIn(facts), { places: glance.places() });
    const stops = stopOf(view);
    if (stops) return stops;
    if (heldBy(rows, 'deposit', view.amount!, null)) return HELD;
    const units = toTokenUnits(view.amount!, route.tokenDecimals);
    if (units === null) return no('next.stopped', `${coin} can’t be split that finely. Use fewer decimal places.`);
    const call = callOf(route, units);
    const fee = await estimateCallFee(read, route.chainId, { from: owner, ...call });
    const checked = checkDeposit({ amount: view.amount!, route, funds, fee });
    if (!checked.ok) return no(`next.${checked.stop.kind}`, STOPS[checked.stop.kind]);
    if (!fee.known) return NO_GAS_PRICE;
    const entry: Entry = {
      ...blank('deposit', owner, view),
      door: { chainId: route.chainId, token: low(route.token), decimals: route.tokenDecimals, address: low(route.address) },
      gas: { coin: facts.gas.coin, fee: fee.amount },
    };
    const list = seen.ok ? seen.data.value.map((one) => ({ at: Date.parse(one.seenAt), amount: one.amount })) : [];
    return {
      shown: view,
      entry,
      words: `Move ${many(view.amount!, coin)} from your wallet to trading. It’s there${about(view.takes) || ' once the exchange has seen it'}.`,
      steps: [
        `Your wallet signs and sends it on ${network}. The network takes about ${roughly(fee.amount)} ${facts.gas.coin} for that`,
        'The network confirms it',
        'It arrives in trading',
      ],
      twin: twinOf(entry, rows, list),
    };
  }
  /** What the network may take of its own coin is kept back twice over: it gets dearer between reading and sending, and some take more than they estimate. */
  const keptBack = (fee: Dec): Scaled => dec(roughUp(2n * (dec(fee) ?? ZERO)))!;
  async function reviewTo(draft: ToSomebody, owner: string, rows: readonly Entry[], to: string): Promise<Looked | Refusal> {
    const purses = await deps.purses(owner);
    if (isRefusal(purses)) return purses;
    const purse = purseFor(purses, draft.asset, draft.amount);
    if (!purse) return no('next.stopped', noPurse(purses, draft.asset));
    const { chainId, network, token, decimals, coin } = purse;
    if (purses.some((one) => one.token !== null && low(one.token) === to))
      return no('next.stopped', 'This is the address of the coin itself. What goes there is lost.');
    const read = node(owner, chainId);
    if (!read) return elsewhereNow(network);
    // what a payment of one unit costs to this address: the size of a payment changes nothing about that
    const fee = await estimateCallFee(read, chainId, { from: owner, ...callOf({ token, address: to }, 1n) });
    if (!fee.known) return NO_GAS_PRICE;
    const facts = payFacts(purses, purse, rows, keptBack(fee.amount), now());
    if (!facts) return WALLET_UNREAD;
    const view = previewOf(draft, wayTo(facts), { places: glance.places(), decimals });
    const stops = stopOf(view);
    if (stops) return stops;
    if (token !== null && (dec(fee.amount) ?? ZERO) > facts.gas.has) return no('next.gas_short', STOPS.gas_short);
    if (heldBy(rows, 'send', view.amount!, to)) return HELD;
    const [gate, passed, must] = await Promise.all([
      signingGate(createProtocolApi(api()), owner),
      deps.passed(owner, chainId),
      mustFor(to, coin, network, chainId, rows),
    ]);
    if (gate.kind === 'refused') return GATES[gate.key];
    const terms = gate.kind === 'needed' ? gate.status : null;
    const entry: Entry = {
      ...blank('send', owner, view, to),
      signed: view.arrives!,
      door: { chainId, token: token && low(token), decimals, address: to },
      gas: { coin: facts.gas.coin, fee: fee.amount },
    };
    return {
      shown: view,
      entry,
      must: [...must, ...(terms ? [{ must: 'accept' as const, id: 'terms', words: terms.text }] : [])],
      terms,
      words: `Send ${many(view.arrives!, coin)} from your wallet to ${to} on ${network}. You can’t undo it.`,
      steps: [
        ...(terms ? ['Your wallet signs that you agree to the text above. That moves nothing'] : []),
        `Your wallet signs and sends it on ${network}. The network takes about ${roughly(fee.amount)} ${facts.gas.coin} for that`,
        `It arrives at ${short(to)} as soon as the network confirms it`,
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
  /** One that has no answer yet holds back the same amount. A deposit that nobody has seen for an hour only asks. */
  const heldBy = (rows: readonly Entry[], kind: Entry['kind'], amount: Dec, to: string | null): boolean =>
    rows.some(
      (one) =>
        open(one) &&
        one.kind === kind &&
        one.to === to &&
        same(one.amount, amount) &&
        (kind === 'withdraw' || now() - (one.sentAt ?? one.at) < UNSEEN_MS),
    );

  // ---------------------------------------------------------------- the one confirmation

  function outcomeOf(one: Entry): MoneyOutcome {
    if (one.is === 'over') return refusal(no('next.refused', one.why ?? 'It was stopped. Nothing left.'));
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
    const run = leave(reviewed, mine).catch((error: unknown): MoneyOutcome => {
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

  async function leave(reviewed: MoneyReviewed, { entry, before, terms }: Made): Promise<MoneyOutcome> {
    const { owner, kind } = entry;
    const answer = await alone(
      owner,
      async (): Promise<MoneyOutcome> => {
        const kept = book(owner);
        const already = kept.of(entry.id);
        if (already) return outcomeOf(already);
        if (acting().owner !== owner) return refusal(NO_WALLET);
        if (now() > reviewed.until) return refusal(no('next.review_old', 'These figures are a minute old. Look again. Nothing was sent.'));
        if (kept.list().some((one) => stage(one) !== 'nothing' && stage(one) !== before.get(one.id)))
          return refusal(no('next.turn_passed', 'You moved money after you looked at these figures. Look again. Nothing was sent.'));
        const refused = kind === 'send' ? await agreed(owner, terms) : await admitted(owner, kind);
        if (refused) return refusal(refused);
        // one that still waited for the person never left, and this one takes its place
        for (const one of kept.list()) if (one.is === 'confirm' || one.is === 'sign') end(kept, one.id, 'You made a new one instead.');
        kept.put(entry);
        // read back: what can't be found again may not leave
        if (!kept.of(entry.id)) return refusal(NO_MEMORY);
        await carry(kept, entry.id, { passkey: true });
        return outcomeOf(kept.of(entry.id)!);
      },
      true,
    );
    moved();
    return answer?.done ?? refusal(BUSY);
  }
  /**
   * Before a person sends to somebody they agree once to a text, by signing it with this wallet. `terms`: what they just agreed to in the
   * review. Our service keeps it, and says who may send at all.
   */
  async function agreed(owner: string, terms: Terms | null): Promise<Refusal | null> {
    const protocol = createProtocolApi(api());
    const gate = await signingGate(protocol, owner);
    if (gate.kind === 'ok') return null;
    if (gate.kind === 'refused') return GATES[gate.key];
    if (terms?.version !== gate.status.version || terms.message !== gate.status.message)
      return no('next.terms', 'There is a text to agree to first. Look again. Nothing was sent.');
    const signed = await acting().sign({ kind: 'message', message: terms.message });
    if (signed.status !== 'signed')
      return no(
        'next.not_agreed',
        `${signed.status === 'failed' ? sentence(signed.message) : 'You turned it down in your wallet.'} Nothing was sent.`,
      );
    const kept = await protocol.representationAccept({ address: owner, version: terms.version, signature: signed.signature });
    return kept.ok ? null : said(kept);
  }
  /** Asked before the person proves who they are. A wallet that isn't connected any more connects once, and is asked about again. */
  async function admitted(owner: string, kind: 'withdraw' | 'deposit'): Promise<Refusal | null> {
    let answer = await deps.allowed(owner, kind);
    if (!answer.ok && /^protocol\.venue_connection_(none|expired)$/.test(answer.code ?? '')) {
      const joined = await acting().connect(owner);
      if (!joined.ok)
        return no('next.not_connected', `${sentence(joined.detail || 'Your wallet didn’t confirm that it is yours')} Nothing was sent.`);
      answer = await deps.allowed(owner, kind);
    }
    return answer.ok ? null : said(answer);
  }
  const end = (kept: Book, id: string, why: string | null, more: Partial<Entry> = {}, from?: Entry['is']) =>
    kept.change(id, { is: 'over', why, endedAt: now(), approval: null, ...more }, from);

  type Proof = { passkey: true } | { totpCode: string };
  /** Goes on from where it stands, as far as it comes without the person. Null: it moved, or says itself what it waits for. */
  async function carry(kept: Book, id: string, proof: Proof): Promise<Refusal | null> {
    const first = kept.of(id)!;
    // our service says before anything is signed whether it wants to hear once more who they are. Only then are they asked
    if (first.is === 'sign' && first.kind === 'withdraw' && first.approval === null) {
      const refused = await withdraw(kept, first);
      if (kept.of(id)!.is !== 'confirm') return refused;
    }
    if (kept.of(id)!.is === 'confirm') {
      const refused = await confirm(kept, kept.of(id)!, proof);
      if (refused) return refused;
    }
    const one = kept.of(id)!;
    if (one.is !== 'sign') return null;
    return one.kind === 'withdraw' ? withdraw(kept, one) : one.kind === 'deposit' ? deposit(kept, one) : paySomebody(kept, one);
  }

  async function confirm(kept: Book, one: Entry, proof: Proof): Promise<Refusal | null> {
    const answer = await deps.confirm(
      api(),
      {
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
          destination: one.to ?? one.owner,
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
        ? no(code, 'Your passkey didn’t confirm it. Nothing left.')
        : code === 'auth.mfa_not_enrolled' || code === 'auth.mfa_required'
          ? no(code, 'Money leaves only after a passkey or an authenticator app says it’s you, and you have neither yet. Add one first.')
          : code === 'auth.mfa_invalid'
            ? no(code, 'That code isn’t right. Type the newest one.')
            : code.startsWith('portal.')
              ? no(code, 'Your passkey didn’t work here. Nothing left. Try again.')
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
    const { way } = one;
    const now = withdrawWays(terms).find((each) => each.id === way!.id);
    const cost = now && costOf(now);
    if (!cost || asset !== one.asset) return `This way out isn’t open any more. ${LOOK_AGAIN}`;
    const [was, is] = [add(dec(way!.networkFee)!, dec(way!.beside)!), add(cost.networkFee, cost.beside)];
    if (is > was || cost.networkFee > dec(way!.networkFee)!)
      return `The fee is ${many(str(is), one.coin)} now, and you saw ${many(str(was), one.coin)}. ${LOOK_AGAIN}`;
    if ((dec(one.amount) ?? ZERO) > facts.may) return `Less than that may leave now. ${LOOK_AGAIN}`;
    return strangers(book(one.owner).list(), list).some((each) => same(each.amount, one.signed)) ? HELD.words : null;
  }

  async function withdraw(kept: Book, one: Entry): Promise<Refusal | null> {
    const told = await outNow(one.owner);
    if (isRefusal(told)) return waits(kept, one.id, told);
    const changed = moreNow(one, told);
    if (changed) return ends(kept, one.id, no('next.changed', changed));
    /** What can't be written down doesn't leave. */
    let unkept = false;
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
      destination: one.to ?? one.owner,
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
        leaves: () => !unkept,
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
    return after(kept, one.id, result);
  }
  async function after(kept: Book, id: string, result: ActionResult): Promise<Refusal | null> {
    if (result.kind === 'outcome') {
      if (!result.outcome.accepted)
        return ends(kept, id, no(result.outcome.refusal.code, `${sentence(result.outcome.refusal.detail)} Nothing left.`));
      kept.change(id, { is: 'left', nonce: result.nonce, sentAt: kept.of(id)?.sentAt ?? now(), why: null });
      return null;
    }
    if (result.kind === 'unknown') {
      kept.change(id, { is: 'asking', sentAt: kept.of(id)?.sentAt ?? now(), why: null });
      return null;
    }
    if (result.kind === 'rejected') return waits(kept, id, no('next.wallet_rejected', 'You turned it down in your wallet. Nothing left.'));
    if (result.kind === 'waiting')
      return waits(kept, id, no('next.wallet_waiting', 'Another request is still open in your wallet. Nothing left.'));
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
    if (result.kind === 'wallet_failed' || !result.code || result.code === PREPARE_UNREAD || result.code === 'idempotency.in_progress')
      return waits(kept, id, why);
    if (result.code === 'identity.step_up_required') {
      const again = no(result.code, 'That confirmation ran out. Confirm once more. Nothing left.');
      kept.change(id, { is: 'confirm', approval: null, why: kept.of(id)!.approval === null ? null : again.words });
      return again;
    }
    return ends(kept, id, why);
  }

  async function deposit(kept: Book, one: Entry): Promise<Refusal | null> {
    const { door } = one;
    const told = await inNow(one.owner);
    if (isRefusal(told)) return waits(kept, one.id, told);
    const { facts, funds, read } = told;
    const { route } = facts;
    const elsewhere =
      route.chainId !== door!.chainId ||
      low(route.token) !== door!.token ||
      low(route.address) !== door!.address ||
      route.tokenDecimals !== door!.decimals;
    if (elsewhere) return ends(kept, one.id, no('next.changed', `The exchange takes money in at another place now. ${LOOK_AGAIN}`));
    if ((dec(one.amount) ?? ZERO) > facts.may) return ends(kept, one.id, no('next.not_enough', STOPS.not_enough));
    const units = toTokenUnits(one.amount, route.tokenDecimals)!;
    const call = { chainId: route.chainId, ...callOf(route, units) };
    return goes(kept, one, call, read, (fee) => {
      const checked = checkDeposit({ amount: one.amount, route, funds, fee });
      return checked.ok ? null : no(`next.${checked.stop.kind}`, STOPS[checked.stop.kind]);
    });
  }
  async function paySomebody(kept: Book, one: Entry): Promise<Refusal | null> {
    const { chainId, token, decimals, address } = one.door!;
    const purses = await deps.purses(one.owner);
    if (isRefusal(purses)) return waits(kept, one.id, purses);
    const purse = purses.find((each) => each.chainId === chainId && (each.token && low(each.token)) === token);
    const read = node(one.owner, chainId);
    if (!read) return waits(kept, one.id, elsewhereNow(one.network ?? 'its network'));
    const facts = purse && payFacts(purses, purse, kept.list(), null, now());
    if (!facts) return waits(kept, one.id, WALLET_UNREAD);
    if ((dec(one.amount) ?? ZERO) > facts.may) return ends(kept, one.id, no('next.not_enough', STOPS.not_enough));
    const call = { chainId, ...callOf({ token, address }, toTokenUnits(one.signed, decimals)!) };
    // of its own coin twice the fee was kept back, and a network that got dearer than that is stopped in any case
    return goes(kept, one, call, read, (fee) =>
      token !== null && fee.known && (dec(fee.amount) ?? ZERO) > facts.gas.has ? no('next.gas_short', STOPS.gas_short) : null,
    );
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
    const [fee, count] = await Promise.all([estimateCallFee(read, chainId, { from: one.owner, ...asked }), readNonce(read, one.owner)]);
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
    // a wallet signs and sends in one go: from here on it may be out
    kept.change(one.id, { is: 'going', count, sentAt: now(), why: null });
    handed.add(one.id);
    const sent = await deps.pay(call, one.owner, count).catch((): Paid => ({ is: 'lost' }));
    if (sent.is === 'sent') kept.change(one.id, { is: 'left', tx: low(sent.hash) });
    else if (sent.is === 'lost') kept.change(one.id, { is: 'asking' });
    else {
      kept.change(one.id, { is: 'sign', sentAt: null, count: null, why: sent.words });
      return no(sent.refused, sent.words);
    }
    return null;
  }

  // ---------------------------------------------------------------- what a move still needs from the person

  async function reply(id: string, answer: Reply): Promise<{ ok: true } | Refused> {
    const { owner } = acting();
    if (!owner) return NO_WALLET;
    try {
      const turn = await alone(
        owner,
        async (): Promise<Refusal | null> => {
          const kept = book(owner);
          const one = kept.of(id);
          if (!one || (one.is !== 'confirm' && one.is !== 'sign')) return NOT_HERE;
          if (answer === 'stop' || (typeof answer === 'object' && 'signature' in answer && answer.signature === 'no')) {
            end(kept, id, null);
            // our service forgets it too, so it can't be signed later from anywhere
            if (one.nonce !== null) await api().call(VENUE_ACTION_SETTLE, { actionKey: one.key });
            return null;
          }
          const code = typeof answer === 'object' && 'code' in answer ? answer.code.replace(/\s/g, '') : null;
          if (one.is === 'confirm' && one.code && code === null) return no('next.code_first', 'Type the code from your authenticator app.');
          const refused = one.kind === 'send' ? await agreed(owner, null) : await admitted(owner, one.kind);
          return refused ?? carry(kept, id, code === null ? { passkey: true } : { totpCode: code });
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
  /** What became of everything that is out. Nothing here sends: it only asks, and writes down what it hears. */
  const look = (): Promise<void> => (looking ??= lookNow().finally(() => (looking = null)));
  async function lookNow(): Promise<void> {
    const { owner } = acting();
    if (!owner) return;
    const kept = book(owner);
    const out = (one: Entry) => open(one) || (one.kind !== 'withdraw' && one.is === 'left' && one.endedAt === null);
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
    if (asking.some((one) => one.kind === 'withdraw')) {
      const list = await listed(owner);
      if (!('refused' in list)) for (const one of asking) if (one.kind === 'withdraw') await findWithdrawal(kept, one, list);
    }
    for (const one of rows)
      if (one.kind === 'send' && out(one) && one.is !== 'going') await (one.is === 'asking' ? findPaid(kept, one) : mined(kept, one, []));
    const coming = rows.filter((one) => one.kind === 'deposit' && out(one) && one.is !== 'going');
    if (coming.length > 0) {
      const seen = await account().deposits(owner);
      for (const one of coming)
        if (one.is === 'asking') {
          if (seen.ok) await findDeposit(kept, one, seen.data.value);
        } else await mined(kept, one, seen.ok ? seen.data.value : []);
    }
  }
  /** Our service lists every withdrawal it sent, with what the exchange shows of it. What isn't on that list, it says for good. */
  async function findWithdrawal(kept: Book, one: Entry, list: readonly Listed[]): Promise<void> {
    const row = list.find((each) => each.nonce === one.nonce);
    if (row && !row.unanswered) {
      if (row.status === 'failed') end(kept, one.id, 'The exchange didn’t pay it out. The money is in trading.', { back: true }, 'asking');
      else kept.change(one.id, { is: 'left' }, 'asking');
      return moved();
    }
    const answer = await api().call(VENUE_ACTION_SETTLE, { actionKey: one.key });
    if (!answer.ok) return;
    const { state, detail } = answer.data;
    if (state === 'accepted') kept.change(one.id, { is: 'left' }, 'asking');
    else if (state === 'refused') end(kept, one.id, `${sentence(detail ?? '')} Nothing left.`, {}, 'asking');
    else if (state === 'never_sent') end(kept, one.id, 'It never left. The money is in trading.', {}, 'asking');
    // `lapsed` is worked out from orders and says nothing about money: the list above tells when a withdrawal can't arrive any more
    else return;
    moved();
  }
  const findDeposit = (kept: Book, one: Entry, seen: readonly VenueDeposit[]) =>
    found(
      kept,
      one,
      seen.flatMap((each) => (same(each.amount, one.amount) ? [{ hash: low(each.txHash), at: Date.parse(each.seenAt) }] : [])),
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
  /** A payment out of the wallet whose answer was lost: among those that fit it, or as the network counts what this wallet sent. */
  async function found(kept: Book, one: Entry, seen: readonly { readonly hash: string; readonly at: number }[]): Promise<void> {
    const taken = new Set(kept.list().flatMap((each) => each.tx ?? []));
    const since = one.sentAt ?? one.at;
    const it = seen.find((each) => !taken.has(each.hash) && each.at >= since - 60_000);
    if (it) {
      kept.change(one.id, { is: 'left', tx: it.hash, why: null }, 'asking');
      return moved();
    }
    if (now() - since < WALLET_MS || one.count === null) return;
    const read = node(one.owner, one.door!.chainId);
    const next = read && (await readNonce(read, one.owner));
    if (next === null) return;
    // the network knows of nothing under its number, or it took another one of ours under it
    const passed = kept
      .list()
      .some((each) => each.id !== one.id && each.count === one.count && each.is === 'left' && each.endedAt !== null);
    if (next > one.count && !passed) {
      if (one.kind === 'send' && one.why === null)
        kept.change(one.id, { why: 'The network took a payment from your wallet at that moment, so it most likely went out.' }, 'asking');
      return;
    }
    end(
      kept,
      one.id,
      'The network knows of no such payment, so the money is in your wallet. If your wallet still asks about it, turn it down there.',
      { doubt: !passed },
      'asking',
    );
    moved();
  }
  async function mined(kept: Book, one: Entry, seen: readonly VenueDeposit[]): Promise<void> {
    if (seen.some((each) => low(each.txHash) === one.tx)) return kept.change(one.id, { endedAt: now() }, 'left');
    const read = node(one.owner, one.door!.chainId);
    const receipt = read && parseReceipt(await read('eth_getTransactionReceipt', [one.tx]).catch(() => null));
    if (!receipt) return;
    if (receipt.status === 'success') kept.change(one.id, { endedAt: now() }, 'left');
    else
      end(kept, one.id, 'The network turned it down. The money is in your wallet; only the network’s fee is gone.', { back: true }, 'left');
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
