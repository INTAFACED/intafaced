/**
 * The one road money takes between trading and the wallet. A person sees it once (`review`), confirms once (`send`), and it goes out
 * once: what they confirmed is written down under a key of its own before anything leaves, everything later happens under that same key,
 * and an answer that got lost is looked up and never sent again. Right before it leaves, the exchange is asked once more: what costs
 * more or can no longer leave is stopped, and the person looks again.
 */
import { coinName } from '@intafaced/contracts/coin-name';
import type { VenueDeposit, VenueListedWithdrawal } from '@intafaced/contracts/protocol-venue-account';
import { VENUE_ACTION_SETTLE } from '@intafaced/contracts/trade-venue-action-procedures';
import type { VenueWithdrawalAsset } from '@intafaced/contracts/trade-venue-door';
import { add, compare, dec, str, sub, ZERO, type Scaled } from '../../../../data/decimal';
import type { confirmWithStepUp } from '../../../../features/account/plain';
import { defaultWay, withdrawWays, WAY_CHANGED } from '../../../../features/money/move/move-flow';
import {
  checkDeposit,
  estimateNetworkFee,
  gasToken,
  readNonce,
  readWalletFunds,
  type DepositStop,
} from '../../../../features/protocol/embedded-wallet/venue-deposit';
import { parseReceipt } from '../../../../features/protocol/wallet/receipt';
import {
  depositCoin,
  networkLabel,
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
import { about, costOf, many, notHere, previewOf, stopped, wayIn, wayOut, type InFacts, type OutFacts } from './ways';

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
const AGAIN = 'again';

export type Node = (method: string, params: unknown[]) => Promise<unknown>;
/** `lost`: the wallet had it and never said whether it went out. */
export type Paid = { is: 'sent'; hash: string } | { is: 'lost' } | { is: 'no'; refused: string; words: string };
export type Pay = (route: VenueDepositRoute, owner: string, units: bigint, count: number) => Promise<Paid>;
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
  readonly allowed: (owner: string, action: Entry['kind']) => Promise<ApiResult<unknown>>;
  readonly confirm: typeof confirmWithStepUp;
  /** Who answers for a network, for the wallet that is open here. Null: nobody can. */
  readonly node: (owner: string, chainId: number) => Node | null;
  /** Has the wallet sign and send a deposit under the number the network expects next. */
  readonly pay: Pay;
  readonly hides: (chainId: number) => boolean;
  /** What a screen shows before anybody presses: what is known this moment, or why it isn't. */
  readonly glance: { readonly out: () => OutFacts | Why; readonly in: () => InFacts | Why; readonly places: () => readonly Place[] | null };
  /** Something of ours may have changed the account: what is on the screen is read again. */
  readonly moved: () => void;
  readonly book: (owner: string) => Book;
  readonly locks?: Pick<LockManager, 'request'>;
  /** What tells this page from every other: two tabs that review in the same moment never name two moves the same. */
  readonly page?: string;
  readonly now?: () => number;
}

interface Made {
  readonly entry: Entry;
  /** How far every move had come when these figures were read: one that came or left since makes them old. */
  readonly before: ReadonlyMap<string, string>;
  /** The same amount went out a moment ago: the person says that they mean it once more. */
  readonly again: boolean;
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
/** A network's fee as a person reads it: three digits that count, rounded up. */
export function roughly(value: Dec): string {
  const amount = dec(value) ?? ZERO;
  const step = 10n ** BigInt(Math.max(0, amount.toString().length - 3));
  return shown(str(((amount + step - 1n) / step) * step));
}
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

type Listed = Pick<VenueListedWithdrawal, 'nonce' | 'amount' | 'status' | 'fee' | 'unanswered' | 'askedAt'>;
/** Withdrawals that our service sent and nobody answered for, and that this browser never wrote down: another device did them. */
const strangers = (rows: readonly Entry[], list: readonly Listed[]): Listed[] =>
  list.filter((one) => one.unanswered && !rows.some((row) => row.nonce === one.nonce));
/** What has no answer yet counts as gone. */
export function gone(kind: Entry['kind'], rows: readonly Entry[], list: readonly Listed[], now: number): Scaled {
  const own = rows.filter((one) =>
    kind === 'withdraw'
      ? one.kind === kind && open(one)
      : // a wallet still shows what it sent until the network has it
        one.kind === kind && (open(one) || (one.is === 'left' && one.endedAt === null)) && now - (one.sentAt ?? one.at) < UNSEEN_MS,
  );
  const others = kind === 'withdraw' ? strangers(rows, list) : [];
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
export function networkOf({ chainId, network }: Pick<VenueDepositRoute, 'chainId' | 'network'>): string {
  const { known, name } = networkLabel(chainId);
  return known ? name : (network ?? `network ${chainId}`);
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
    if (elsewhere || draft.do === 'send') return elsewhere!;
    if (status()?.venue.practice) return stopped('account', PLAY.words);
    const out = draft.from === 'trading' ? glance.out() : null;
    const into = out === null ? glance.in() : null;
    if (out) return 'why' in out ? stopped('account', out.why) : previewOf(draft, wayOut(out), { places: glance.places(), held: out.held });
    return 'why' in into! ? stopped('account', into.why) : previewOf(draft, wayIn(into!), { places: glance.places() });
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
    const waits = gone('withdraw', book(owner).list(), list, now());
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
    if (!read) return no('next.other_network', `Your wallet is on another network. Switch it to ${network} first. Nothing left.`);
    const funds = await readWalletFunds(read, route, owner);
    if (!funds.token.known || !funds.gas.known) return WALLET_UNREAD;
    const waits = gone('deposit', book(owner).list(), [], now());
    const gas = { coin: gasToken(route.chainId).symbol, has: dec(funds.gas.amount) ?? ZERO };
    const may = sub(dec(funds.token.amount) ?? ZERO, waits);
    return { facts: { coin: depositCoin(route), exchange: exchange(), route, network, may, gas }, funds, read };
  }

  // ---------------------------------------------------------------- the review

  /** The same amount, sent this way a moment ago: from here, or as the exchange lists it. */
  function twinOf(kind: Entry['kind'], amount: Dec, signed: Dec, rows: readonly Entry[], list: readonly { at: number; amount: Dec }[]) {
    const at = now();
    const own = rows.find(
      (one) =>
        one.kind === kind &&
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
    if (elsewhere || draft.do === 'send') return no('next.stopped', elsewhere!.problems[0]!.words);
    const up = status();
    if (!up) return UNREAD;
    if (up.venue.practice) return PLAY;
    const { owner } = acting();
    if (!owner) return NO_WALLET;
    const rows = book(owner).read();
    if (rows === null) return NO_MEMORY;
    const answer = await (draft.from === 'trading' ? reviewOut(draft, owner, rows) : reviewIn(draft, owner, rows));
    if (isRefusal(answer)) return answer;
    const { shown: view, entry, words, steps, twin } = answer;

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
    const must: Must[] = twin
      ? [{ must: 'accept', id: AGAIN, words: `Once more: ${many(entry.amount, entry.coin)} ${twin.words} ${ago(now() - twin.at)}.` }]
      : [];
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
    made.set(one, { entry: frozen(entry), before: new Map(rows.map((each) => [each.id, stage(each)])), again: twin !== null });
    return one;
  }
  /** A review without its seal, which only this file puts on. */
  type Plain = Pick<MoneyReviewed, 'id' | 'draft' | 'preview' | 'words' | 'steps' | 'must' | 'until' | 'changed'>;
  type Looked = { shown: MoneyPreview; entry: Entry; words: string; steps: string[]; twin: ReturnType<typeof twinOf> };
  type Move = Extract<MoneyDraft, { do: 'move' }>;
  const stopOf = (view: MoneyPreview): Refusal | null => {
    const stops = view.problems.find((one) => one.weight === 'stops');
    return stops || view.amount === null || view.fee === null ? no('next.stopped', stops?.words ?? 'How much?') : null;
  };
  function blank(kind: Entry['kind'], owner: string, view: MoneyPreview): Entry {
    const at = now();
    const id = `${kind}:${at.toString(36)}.${(reviews += 1)}.${page}`;
    const coin = view.way!.asset;
    return {
      id,
      kind,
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
      is: kind === 'withdraw' ? 'confirm' : 'sign',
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

  async function reviewOut(draft: Move, owner: string, rows: readonly Entry[]): Promise<Looked | Refusal> {
    const told = await outNow(owner);
    if (isRefusal(told)) return told;
    const { facts, list, asset } = told;
    const view = previewOf(draft, wayOut(facts), { places: glance.places(), held: facts.held });
    const stops = stopOf(view);
    if (stops) return stops;
    const { networkFee, beside } = costOf(facts.way)!;
    const signed = str(sub(dec(view.amount)!, beside));
    if (strangers(rows, list).some((one) => same(one.amount, signed)) || heldBy(rows, 'withdraw', view.amount!)) return HELD;
    const entry: Entry = {
      ...blank('withdraw', owner, view),
      asset,
      signed,
      way: { id: facts.way.id, networkFee: str(networkFee), beside: str(beside), route: facts.way.route ?? null },
    };
    const on = view.way!.network ? ` on ${view.way!.network}` : '';
    return {
      shown: view,
      entry,
      words: `Take ${many(view.amount!, facts.coin)} out of trading. ${many(view.arrives!, facts.coin)} arrives in your wallet${on}${about(view.takes)}.`,
      steps: [
        'You confirm that it’s you',
        beside > ZERO
          ? `Your wallet signs for ${many(signed, facts.coin)}. ${facts.exchange} takes ${many(str(beside), facts.coin)} beside it`
          : 'Your wallet signs',
        'It leaves trading',
        `It arrives in your wallet${on}`,
      ],
      twin: twinOf(
        'withdraw',
        view.amount!,
        signed,
        rows,
        list.filter((one) => one.status !== 'failed').map((one) => ({ at: Date.parse(one.askedAt), amount: one.amount })),
      ),
    };
  }
  async function reviewIn(draft: Move, owner: string, rows: readonly Entry[]): Promise<Looked | Refusal> {
    const [told, seen] = await Promise.all([inNow(owner), account().deposits(owner)]);
    if (isRefusal(told)) return told;
    const { facts, funds, read } = told;
    const { route, coin, network } = facts;
    const view = previewOf(draft, wayIn(facts), { places: glance.places() });
    const stops = stopOf(view);
    if (stops) return stops;
    if (heldBy(rows, 'deposit', view.amount!)) return HELD;
    const units = toTokenUnits(view.amount!, route.tokenDecimals);
    if (units === null) return no('next.stopped', `${coin} can’t be split that finely. Use fewer decimal places.`);
    const fee = await estimateNetworkFee(read, route, owner, units);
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
      twin: twinOf('deposit', view.amount!, view.amount!, rows, list),
    };
  }
  /** One that has no answer yet holds back the same amount. A deposit that nobody has seen for an hour only asks. */
  const heldBy = (rows: readonly Entry[], kind: Entry['kind'], amount: Dec): boolean =>
    rows.some(
      (one) =>
        open(one) && one.kind === kind && same(one.amount, amount) && (kind === 'withdraw' || now() - (one.sentAt ?? one.at) < UNSEEN_MS),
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
    if (mine.again && !given.accept?.includes(AGAIN))
      return Promise.resolve(
        refusal(no('next.again', 'The same went out a moment ago. Say that you mean it once more. Nothing was sent.')),
      );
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

  async function leave(reviewed: MoneyReviewed, { entry, before }: Made): Promise<MoneyOutcome> {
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
        const refused = await admitted(owner, kind);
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
  /** Asked before the person proves who they are. A wallet that isn't connected any more connects once, and is asked about again. */
  async function admitted(owner: string, kind: Entry['kind']): Promise<Refusal | null> {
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
    if (first.is === 'confirm') {
      const refused = await confirm(kept, first, proof);
      if (refused) return refused;
    }
    const one = kept.of(id)!;
    if (one.is !== 'sign') return null;
    return one.kind === 'withdraw' ? withdraw(kept, one) : deposit(kept, one);
  }

  async function confirm(kept: Book, one: Entry, proof: Proof): Promise<Refusal | null> {
    const answer = await deps.confirm(
      api(),
      {
        scope: 'trade.step_up.venue.withdraw',
        purpose: 'venue.withdraw',
        target: one.key,
        amount: one.signed,
        fields: { withdrawalKey: one.key, owner: one.owner, subAccount: '', asset: one.asset, amount: one.signed, destination: one.owner },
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
        : code === 'auth.mfa_required'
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
      destination: one.owner,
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
      kept.change(id, { is: 'confirm', approval: null, why: again.words });
      return again;
    }
    return ends(kept, id, why);
  }

  async function deposit(kept: Book, one: Entry): Promise<Refusal | null> {
    const { door, gas } = one;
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
    const [fee, count] = await Promise.all([estimateNetworkFee(read, route, one.owner, units), readNonce(read, one.owner)]);
    const checked = checkDeposit({ amount: one.amount, route, funds, fee });
    if (!checked.ok) return ends(kept, one.id, no(`next.${checked.stop.kind}`, STOPS[checked.stop.kind]));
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
    const sent = await deps.pay(route, one.owner, units, count).catch((): Paid => ({ is: 'lost' }));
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
          return (await admitted(owner, one.kind)) ?? carry(kept, id, code === null ? { passkey: true } : { totpCode: code });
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
    const out = (one: Entry) => open(one) || (one.kind === 'deposit' && one.is === 'left' && one.endedAt === null);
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
  async function findDeposit(kept: Book, one: Entry, seen: readonly VenueDeposit[]): Promise<void> {
    const taken = new Set(kept.list().flatMap((each) => each.tx ?? []));
    const since = one.sentAt ?? one.at;
    const found = seen.find(
      (each) => !taken.has(low(each.txHash)) && Date.parse(each.seenAt) >= since - 60_000 && same(each.amount, one.amount),
    );
    if (found) {
      kept.change(one.id, { is: 'left', tx: low(found.txHash) }, 'asking');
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
    if (next > one.count && !passed) return;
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
