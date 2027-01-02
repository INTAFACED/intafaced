import {
  canonical,
  chooseSigner,
  createVenueActions,
  didNothing,
  draftId,
  entryAnswer,
  findOutAll,
  holdBook,
  inMarket,
  keys,
  planMemory,
  protectionClientId,
  readExitsNow,
  runExitMove,
  SESSION_NEEDED,
  whenConnected,
  type Acting,
  type ActionResult,
  type Asked,
  type Box,
  EXIT_LEG_NAMES,
  type ExitLeg,
  type Held,
  type HoldBook,
  type Proof,
  type Told,
  type VenueAccountSummary,
  type VenueApi,
  type VenueOrder,
  type VenueUp,
} from '../../../features/trade/plain';
import { exitStands } from '../../../features/trade/screen/futures/exit-read-back';
import { PREPARE_UNREAD } from '../../../features/trade/venue/send-action';
import { TRADE_LIMIT_GET } from '@intafaced/contracts/trade-limit-procedures';
import { venueClientOrderId } from '@intafaced/venue-contracts';
import { accountStanding, accountTurn as stands, clearsWithAccount, watchAccountTurns } from '../../../shared/account-stands';
import type { ApiClient } from '../../../shared/api';
import { inCompany, untilBeat } from '../../../shared/together';
import { partsInCents } from '../../base/exits-of';
import { goodUntil } from '../../base/good-until';
import type { OwnSlips } from '../../base/slippage';
import { stopNoun } from '../../base/stop-words';
import type {
  AtOnce,
  Draft,
  Guard,
  Hold,
  Known,
  Live,
  MarketId,
  Outcome,
  Preview,
  Problem,
  Refused,
  Reviewed,
  Short,
  Underway,
} from '../../plug';
import type { Rules } from '../../plug/rest';
import type { Allow, Offered } from '../access';
import { cell } from '../cell';
import type { Store } from '../store';
import { add, compare, dec, SCALE, str, sub, ZERO, type Scaled } from './amounts';
import { behindMarket } from './aside';
import { openAfter, positionIn, readFacts, readResults, readSoFar, shifted, type Facts } from './facts';
import { guardsOf } from './guards';
import {
  arrived,
  asHold,
  became,
  before,
  besideWords,
  filledWords,
  isBeside,
  BOTH_MAY_REST,
  closesAll,
  doesOf,
  heldBack,
  nameOf,
  toldWords,
  nothingLeft,
  notBefore,
  someArrived,
  stillWaits,
  UNSENT,
  uncancelled,
} from './holds';
import { asExchange, endsFirst } from './ends';
import { isCoin, ofCoin, sellsAtAgreed } from './coin-kind';
import { keepLine, lookAt, owes, setOn, type KeepStep } from './keep';
import { bringRarer, isRarer, rarerNow } from './rarer-later';
import { judgeMargin, marginTo } from './margin';
import { asTheyStand, wordsNow, type Lists } from './as-it-stands';
import { isVenueOrderFinal, isVenueOrderWorking } from './order-status';
import { reviewMemory } from './moved';
import { FILLED, opened, stoodIn, unseen, withReadBack, type Stood } from './read-back';
import { soonFrom } from './soon';
import {
  batches,
  cancelStep,
  CHANGED,
  leftovers,
  namesOf,
  rungName,
  sameSetting,
  stillOpen,
  type Moving,
  type Plan,
  type Step,
} from './plan';
import { pressBook, unsentWords } from './pressed';
import { answered, closedAll, isWide, list, onesOf, planOf, refusal, together, type Turned, type Whole, type Wide } from './plans';
import { partsOf } from './targets';
import { blank, covered, exitsOn, judgeClose, judgeOpen, judgeProtect, leverageFor, leveragePreview, PAST_END, type Judged } from './rules';
import type { Depth } from './cost';
import { stillOf, type SoFar } from './so-far';
import type { Pieces, Schedules } from './still-trades';
import { spreadsIn } from '../../base/spread';
import { inCoin, marginInDollars, NO_RATE, otherDollar, planInDollars, previewInDollars, type RateOf } from './in-dollars';
import { paidIn } from './names';
import {
  cents,
  ANOTHER_ACCOUNT,
  bothFirst,
  brokeUnsent,
  partWay,
  EXCHANGE_AWAY,
  feeFirst,
  MOVE_UNFINISHED,
  STOPPED,
  TRADING_FIRST,
  frozenFirst,
  clock,
  coinOf,
  notSent,
  passes,
  refusedAs,
  shown,
  tradesCoins,
  unheard,
  type Refusal,
} from './words';

/** A review speaks for half a minute, like the desk's own. */
// Like transfer reviews, keep the page and a page-wide sequence. A second engine can start on the same page.
const PAGE = Math.round(performance.timeOrigin * 1000).toString(36);
let reviews = 0;
const REVIEW_MS = 30_000;
/**
 * One that only makes a trade smaller goes out this much longer: a slow account or a page that stood still never shuts the way out. It is judged on the
 * newest account before it leaves, its size and its worst price stay what was read, and its key was made with it, so it never goes twice.
 */
const CLOSE_GOES_MS = 30_000;
const LOOK_MS = 4_000;
const LOOKED_AT_MS = 12_000;
const AT_ONCE = 3;
/** What was read about a market speaks for now this long, where nobody says it better. */
const SPEAKS_MS = 10_000;
/** After this long without an answer the account counts as unread, and no longer as being checked. */
const CHECK_MS = 6_000;
const ASK_AGAIN_MS = 3_000;
const SHARED_MS = 2_500;
const RATES_MS = 60_000;
const RATES_AGAIN_MS = 10_000;
const SUMS_AGAIN_MS = 15_000;
/** After this long an exchange shows what it took, so a stop that it doesn't show then isn't there. */
const LEG_SETTLES_MS = 60_000;
/** What became of a lost order counts as heard once it stood on a screen for this long: time enough to read it. */
const HEARD_MS = 3_000;

/** `at`: when the exchange said it, by its own clock. Null: it may have changed since, and it is being asked for again. */
export type Standing = Whole & { readonly at?: number | null; readonly summary?: VenueAccountSummary | null };

export interface OrdersDeps {
  readonly spreads?: Live<readonly import('../../plug').Spread[]>;
  /** Asked for each time: a renewed sign-in has a client of its own. */
  readonly api: () => ApiClient;
  readonly venue: () => VenueApi;
  readonly status: () => VenueUp | null;
  readonly acting: () => Acting;
  /** Says when somebody else may be acting. After a reload the wallet is known only a moment later, and so is its list. */
  readonly watchActing?: (changed: () => void) => () => void;
  readonly box?: Box;
  readonly locks?: Pick<LockManager, 'request'>;
  /** Called when something of ours may have changed the account, and in which market, so that what is on the screen is read again. */
  readonly moved?: (market: string) => void;
  /** What one of the dollar coin that this market's list counts in is worth, at the rate the account was converted with. Null: not known. Not there: nobody does. */
  readonly rate?: RateOf;
  /** What the account stands at in front of this market, or of several, for the moment before one was read. */
  readonly standing?: (market: string | null) => Short;
  /** Everything that is open or rests, in every market, as the screen shows it. Null: not read yet. */
  readonly whole?: () => Standing | null;
  /** The person's own rule met now, as the rest of the screen already shows it. Null: unread or none. */
  readonly ownRule?: () => Rules['met'] | null;
  /** Whether what was asked for at this moment still says what is there. The account's own reads go by the same rule. */
  readonly speaks?: (askedAt: number) => boolean;
  /** Says when nothing from before speaks for now any more: the page is seen again, or its line is back. */
  readonly onLookAgain?: (hear: () => void) => () => void;
  /** The order book of a market, when one is on the screen: what a size costs is counted in it. */
  readonly depth?: (market: string, fresh?: boolean) => Depth | null;
  /** The step that gives a permission the ticket asks for, so that a screen can offer it there. */
  readonly offer?: (what: Offered) => NonNullable<Problem['next']>;
  /** Why it didn't come when it was asked for last. */
  readonly turnedDown?: (what: Offered) => string | null;
  /** The exchange said that this browser may not trade yet, asked for if nobody knows. False when nobody could say: then sending finds out, before anything is signed. */
  readonly tradingFirst?: () => boolean | Promise<boolean>;
  /** The wallet signs this close or cancel by itself, so it needs no permission (`createAccess`). `lacks`: none is here that could sign it. */
  readonly closesByWallet?: (lacks: boolean) => Promise<boolean>;
  /** The account is known to be frozen: then no permission can be given, and none is offered. */
  readonly frozenNow?: () => Promise<boolean>;
  /** The same for our fee: then both are asked for in one step, before an order that has one. */
  readonly feeFirst?: () => boolean;
  /** What was read ahead about our fee. Only for what a screen says while its own read is on its way: a review asks the exchange itself. */
  readonly feeAgreed?: (owner: string) => boolean | null;
  /** Their wallet is one they brought, and asks them about each thing it signs. */
  readonly asksThem?: () => boolean;
  /** Which device loses its permission when this is allowed, as a sentence (`roomWords`). Empty: none does. */
  readonly makesRoom?: (what: Offered) => string;
  /** When the exchange showed what this wallet allowed on this page. A look from before that still says no, and would ask the wallet twice. */
  readonly shownAt?: (what: Allow, owner: string) => number | null;
  /** What rests at the exchange and what is over there, for whatever is told of an order after its answer. */
  readonly lists?: Store<Lists>;
  /** The leverage and the margin on the ticket for a new trade there. Without it an order that names none goes at what the market is set to. */
  readonly usual?: (
    market: Facts['market'],
    set: Facts['leverage'],
  ) => { readonly leverage: string; readonly marginMode: 'cross' | 'isolated' | null };
  /** How far the person lets an order at the market go, where it says nothing of its own. */
  readonly slips?: () => OwnSlips;
  /** What the open trade in a market made or lost so far, as far as the account's own reads reach back. */
  readonly soFar?: (market: string) => SoFar | null;
  /** What the exchange works off over time: as the screen has it, and as it is now, for a review. */
  readonly overTime?: { readonly shown: () => Pieces; readonly now: () => Promise<Pieces> };
  /** What goes at worst with a trade that ends before its stop can fill at the farthest: counted for the whole account, like the warning about a missing stop. */
  readonly atMost?: (draft: Draft, then: Preview) => Preview;
}

/**
 * Whether anything of it waits for a yes to our fee: what opens a trade, and what sells a coin for who never agreed to any. A purchase of a coin has no
 * fee, and a way out never waits: a close, a stop or a target goes at what they agreed to, or without a fee (`withinAgreed` at our service's door).
 */
const waitsForFee = ({ steps }: Plan, facts: Facts): boolean =>
  steps.some(
    (step) => step.do === 'order' && (isCoin(facts) ? step.intent.side === 'sell' && !sellsAtAgreed(facts) : !step.intent.reduceOnly),
  );
/** The same, before anything was read. False where it isn't sure: its review finds out. */
const surelyWaitsForFee = (draft: Draft): boolean =>
  draft.do === 'flip' ||
  draft.do === 'ladder' ||
  (draft.do === 'open' && !(tradesCoins(draft.market) && draft.side === 'long')) ||
  (draft.do === 'close' && tradesCoins(draft.market));

/** What one review sends in one market. */
interface Made {
  /** Its own name in the memory of what was sent. */
  readonly id: string;
  /** What it does here: "close everything" is a close in each market. */
  readonly draft: Draft;
  readonly plan: Plan;
  readonly words: string;
  readonly turn: number;
  readonly owner: string;
  /** Which of the accounts behind that address it was judged on: a copy may have taken its place since, or it came back. */
  readonly stands: number;
  /** When our service judged it, by its own clock: the same order signed after that, on whatever device, isn't sent again. */
  readonly judgedAt: string | null;
  /** When the figures it rests on were read. */
  readonly readAt: number;
  /** What was written down last before something left this browser. Null while nothing has. */
  left: string | null;
}
interface Press {
  readonly each: readonly Made[];
  /** Several markets in one press: what became of each is told. */
  readonly wide: boolean;
  /** How large each trade was at the review, where orders are cancelled that could fill first (`read-back.ts`). */
  readonly stood?: Stood;
  sending?: Promise<Outcome>;
}
type First = () => Promise<Refusal | null>;
/** Hears of what was asked for, right before it leaves. A step around it is something else: that one may go and the order not. */
type Leaves = (proof: Proof) => void;
/** The same questions, asked once for everything one press is judged on. */
type Reads = Pick<Parameters<typeof readFacts>[0], 'venue' | 'api'>;

type Part = NonNullable<Extract<Outcome, { result: 'accepted' }>['parts']>[number];
export type Sent =
  | {
      readonly is: 'taken';
      readonly filled: string;
      readonly price: string | null;
      readonly ids: readonly string[];
      readonly protected?: boolean;
      /** When one signed action was several orders, what became of each. */
      readonly parts?: readonly Part[];
    }
  | { readonly is: 'refused'; readonly refusal: Refusal }
  /** `beside`: what else may stand until the answer comes. `known`: what is known by now, said in place of "no answer yet". */
  | { readonly is: 'unanswered'; readonly beside?: string; readonly known?: string };

const refused = ({ refused: code, words }: Refusal): Outcome => ({ result: 'refused', code, words });
const nothingSent = (why: Refusal): Outcome => refused({ ...why, words: `${why.words} Nothing was sent.` });
const NOT_FILLED = refusal('next.not_filled', 'Not filled: the price moved. Nothing was bought or sold.');
/** What is about something that is open or waits already, and not about something new. */
const ABOUT_OPEN = new Set<Draft['do']>([
  'close',
  'protect',
  'flip',
  'margin',
  'change order',
  'move orders',
  'cancel',
  'close all',
  'protect all',
  'leave',
]);
/** What needs to know what the open trade made or lost so far. */
const SUMMED = new Set<Draft['do']>(['close', 'protect', 'flip']);
const turnedDown = (why: Refusal): Extract<Sent, { is: 'refused' }> => ({ is: 'refused', refusal: why });
/** External: how an exchange turns down an order that may only wait, as in "Post only order would have immediately matched". */
const WOULD_TRADE = /post.only|asked only to rest/i;
const pause = (ms = 700) => new Promise((resolve) => setTimeout(resolve, ms));
/**
 * How often the exchange is asked whether what had to go first is there, before the order after it leaves. It answers at once that it took a cancel, and its
 * lists showed that up to ten seconds later (Hyperliquid's test network, 2 Jan 2027). Whoever gives up sooner has cancelled an order and placed none. So
 * four quick looks, and then slower ones for about a quarter of a minute in all.
 */
const BEFORE_IT_LEAVES = 9;
const pauseBefore = (look: number) => pause(look < 4 ? 700 : 2_500);
/** Our engine reads an order that fills in parts every five seconds, and once more before it takes it off its list. */
const ENGINE_LOOKS = 9;
const ENGINE_LOOK_MS = 1_500;
const least = (a: Scaled, b: Scaled): Scaled => (compare(a, b) < 0 ? a : b);
/** The exchange doesn't know that order any more, or it was over already. */
const GONE = new Set(['unknown_order', 'order_final']);
/** What a step that never went out leaves undone. An order is what was asked for, so its absence is always said. */
const undone = (steps: readonly Step[]): string[] => steps.flatMap((step) => step.without ?? (step.do === 'order' ? UNSENT : []));

/** The same of every step, also of one that has no words of its own for it. */
const neverSent = (steps: readonly Step[], market: string): string[] => [
  ...new Set(
    steps.map(
      (step) =>
        step.without ??
        (step.do === 'order'
          ? UNSENT
          : step.do === 'sweep'
            ? `If anything still rests in ${coinOf(market)}, it stays.`
            : `${nameOf(step, market)} wasn't sent.`),
    ),
  ),
];

const sentence = (words: string): string => (/[.!?]$/.test(words) ? words : `${words}.`);
const capital = (words: string): string => words.replace(/^./, (one) => one.toUpperCase());
/** What stays undone when a step of several orders that move has no answer: the new one it was for, and the orders whose turn never came. */
function unmoved(steps: readonly Step[], at: number): string[] {
  const { do: does, moves } = steps[at]!;
  const later = [...new Set(steps.slice(at + 1).flatMap((step) => (step.moves && step.moves !== moves ? [step.moves] : [])))];
  return [
    ...(does === 'act' ? ['No new one was placed for it.'] : []),
    ...(later.length > 0 ? [`Not touched: ${list(later.map((one) => one.name))}.`] : []),
  ];
}
const leftUndone = (steps: readonly Step[], at: number, market: string): string[] =>
  steps[at]!.moves ? unmoved(steps, at) : [...uncancelled(steps.slice(at + 1), market), ...undone(steps.slice(at + 1))];

/** A send ends early only while nothing of it has left: the person stopped it, or the review it rests on is over. */
interface Way {
  /** Aborted: nothing of it left, and nothing ever will. */
  readonly over: AbortSignal;
  /** From here on it can't be taken back, and only its answer ends it. Throws when it is over already. */
  readonly leaves: () => void;
  /** Nobody read its review (`Underway.atOnce`): what it may be. */
  readonly atOnce: AtOnce | undefined;
}
/** Notes what is about to leave the browser. It throws when that can't be kept or the send is over, and then nothing leaves. */
export interface Note {
  (proof: Proof, asked?: readonly Asked[]): void;
  readonly over: AbortSignal;
  /** Another wallet or another account stands here than the one that pressed: nothing is signed for that one. */
  readonly elsewhere: () => Refusal | null;
  /** That, and for a ladder whether anything else was sent in its market. Asked before an order is made ready, each time, and once more right before it leaves. */
  readonly stops: () => Refusal | null;
  /** Nobody read its review (`Underway.atOnce`): the most it may be worth. */
  readonly atOnce: string | undefined;
}
const TOO_SLOW: Refusal = { refused: 'next.too_slow', words: 'That took too long. Nothing was sent.' };
/**
 * How long a press may take before anything of it has left, counted from the press and never from its review: whoever pressed in time isn't told
 * afterwards that the review was too old. The worst price that was read stays the limit all the while.
 */
const SEND_MS = 45_000;
/** What a close can do without is waited for this long, and so is a figure that may be missing. On a slow day every question takes seconds. */
const WAITS_MS = 2_500;
/** What was read this long ago still says what a close is about, when the account answers late. */
const RECENT_MS = 60_000;
/** So long nobody is offered a second close beside one that has no answer: it is found out first. After that the way out is open again. */
const CLOSE_HELD_MS = 30_000;
/** Once the account shows that everything is closed, what is only tidied up after it is waited for this long before the person hears. */
const TOLD_MS = 800;
/** Everything the page reads anew lets the one look go first that the receipt waits for, for this long. */
const LOOK_FIRST_MS = 1_000;
/** How long whatever comes next in a market waits for what is still tidied up there. */
const TIDY_WAITS_MS = 15_000;
/** Whatever comes first: the answer, or null once this time is over. The question goes on. */
const within = <T>(job: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([job, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);
const ONLY_THIS = 'Your account is frozen: this only closes, and the dollars stay in your trading account.';
const BY_WALLET = 'Your wallet signs this close itself, and the dollars stay in your trading account.';
const ONLY_NOW = refusal('next.frozen_only_now', 'Your account is frozen, so a trade closes only at the market. Nothing was sent.');
const ONLY_CLOSES = refusal(
  'next.frozen_only_closes',
  'Your account is frozen, so its stop loss and take profit can’t be changed. You can still close all or part of the trade. Nothing was sent.',
);
const EXITS_STAY = refusal(
  'next.frozen_exits_stay',
  'Your account is frozen, so the stop loss and take profit of an open trade can’t be cancelled. You can still close the trade and cancel open orders. Nothing was sent.',
);
const REVIEW_OLD: Refusal = { refused: 'next.review_old', words: 'Review expired. Nothing was sent. Review it again.' };

const frozen = <T>(value: T): T => {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(frozen);
    Object.freeze(value);
  }
  return value;
};

const MONEY_UNREAD: Refusal = {
  refused: 'next.account_unread',
  words: 'What this would leave free in your account can’t be read right now.',
};

/** Both the review and the last read before the order leaves need the same answers. */
const opens = (draft: Draft) => draft.do === 'open' || draft.do === 'flip' || draft.do === 'ladder';
const unreadOpening = (draft: Draft, facts: Facts) => (opens(draft) && facts.moneyUnread ? MONEY_UNREAD : null);
const feeRefusal = (plan: Plan, facts: Facts) => (facts.feeAllowed === false && waitsForFee(plan, facts) ? feeFirst(facts.status) : null);

/** What a look at the market and the account finds against something that was reviewed. */
function turnsAway({ draft, plan }: { readonly draft: Draft; readonly plan: Plan }, facts: Facts): Outcome | null {
  const needed = unreadOpening(draft, facts);
  if (needed) return nothingSent(needed);
  const changed = plan.again(facts);
  if (changed) return refused(changed);
  const fee = feeRefusal(plan, facts);
  return fee && nothingSent(fee);
}

const marginIn = (step: Step): string[] => (step.do === 'act' && step.intent.kind === 'update_isolated_margin' ? [step.intent.amount] : []);

const UNREADABLE: Refusal = {
  refused: 'next.no_memory',
  words: "This browser can't show what it sent before, so an order could go out twice. Nothing was sent.",
};

export function createOrders(deps: OrdersDeps) {
  const {
    api,
    venue,
    status,
    acting,
    box = localStorage,
    locks = navigator.locks,
    moved,
    standing,
    depth,
    offer,
    turnedDown: whyNot,
    tradingFirst,
    closesByWallet,
    frozenNow,
    feeFirst: lacksFee,
    asksThem,
    makesRoom,
    shownAt,
    feeAgreed,
    soFar,
    overTime,
    usual,
    slips,
    lists,
    watchActing,
    whole,
    ownRule,
    speaks = (askedAt: number) => Date.now() - askedAt < SPEAKS_MS,
    onLookAgain,
    atMost = (_, then) => then,
  } = deps;
  /** What is being sent right now, by its review: from the moment nothing unanswered stood in its way until its answer. */
  const plans = new Map<string, Held>();
  const actions = createVenueActions(
    acting,
    planMemory({
      holds: (market) => [...plans.values()].some((one) => one.market === market),
      wroteDown: (key) => [...plans.values()].some(({ sent }) => sent.some((proof) => proof.key === key)),
      words: 'Review this first. Nothing was sent.',
    }),
  );
  /** Only what `review` puts here can be sent. A copy, an edited one or one made by hand is not in it. */
  const made = new WeakMap<Reviewed, Press>();
  const holds = cell<readonly Hold[]>({ is: 'known', value: [], at: Date.now() });
  const told = cell<readonly Told[]>({ is: 'known', value: [], at: Date.now() });
  const lastReviews = reviewMemory();
  const known = new Map<string, Facts>();
  /** When the look behind `known` was asked for. */
  const began = new Map<string, number>();
  const looked = new Map<string, number>();
  const looks = cell<number>({ is: 'known', value: 0, at: Date.now() });
  let fronts = '';

  /** Since when somebody watches what became of lost orders, and what came in while they did. */
  let watchers = 0;
  let watchedFrom = Infinity;
  const onScreen = new Set<string>();
  const heard = (one: Told) => watchers > 0 && onScreen.has(one.review) && Date.now() - one.at >= HEARD_MS;
  /** What was found out about one, as it stands now. */
  const toldNow = (one: Told): string => wordsNow({ ...one, words: toldWords(one) }, lists?.read() ?? null);
  const toldLive: Live<readonly Told[]> = {
    read: told.read,
    watch(onChange) {
      if (watchers === 0) watchedFrom = Date.now();
      watchers += 1;
      const stop = told.watch(onChange);
      return () => {
        stop();
        watchers -= 1;
        if (watchers > 0) return;
        watchedFrom = Infinity;
        onScreen.clear();
      };
    },
  };

  const book = (): HoldBook | null => {
    const { owner } = acting();
    return owner ? holdBook(owner, box) : null;
  };
  const tellHolds = () => {
    const mine = book();
    const at = Date.now();
    try {
      const sent = mine?.list() ?? [];
      for (const one of mine?.told() ?? []) if (one.at >= watchedFrom && !globalThis.document?.hidden) onScreen.add(one.review);
      told.set({ is: 'known', value: (mine?.told() ?? []).map((one) => ({ ...one, words: toldWords(one) })), at });
      // Until it is heard which account stands there, nobody can say whether these are its own.
      const whose = sent.every((one) => mine!.isHere(one));
      holds.set(whose ? { is: 'known', value: sent.map(asHold), at } : { is: 'loading' });
    } catch {
      holds.set({ is: 'unknown', why: UNREADABLE.words });
    }
  };

  /** What every market's decision shares (the account, its orders, the list) is asked once for all that are only looked at. */
  const shared = new Map<string, { at: number; answer: Promise<unknown> }>();
  // What any of these says about the account before is over at once, also before anybody looks again.
  clearsWithAccount(() => {
    for (const memory of [known, began, glanced, silent, doubts, older, own, shared]) memory.clear();
    paid = null;
    return () => {
      looks.set({ is: 'known', value: 0, at: Date.now() });
      tellHolds();
    };
  });
  const once = <T extends object>(from: T, owner: string, had = shared, lives = SHARED_MS): T =>
    new Proxy(from, {
      get(target, name) {
        const ask = Reflect.get(target, name) as unknown;
        if (typeof ask !== 'function') return ask;
        return (...asked: unknown[]) => {
          const first = asked[0] as { path?: string } | string | undefined;
          const key = `${owner} ${String(name)} ${typeof first === 'object' ? first.path : (first ?? '')} ${name === 'leverage' ? String(asked[1]) : ''}`;
          const last = had.get(key);
          if (last && Date.now() - last.at < lives && (had !== shared || speaks(last.at))) return last.answer;
          const answer = Reflect.apply(ask, target, asked) as Promise<unknown>;
          had.set(key, { at: Date.now(), answer });
          return answer;
        };
      },
    });

  /** One moment for every market of one press. */
  const oneMoment = (owner: string): Reads => {
    const had: typeof shared = new Map();
    return { venue: once(soonFrom(venue()), owner, had, Infinity), api: once(soonFrom(api()), owner, had, Infinity) };
  };

  /** What this account pays moves with a month of trading, so it is asked once a minute, as on today's desk. */
  let paid: { owner: string; until: number; unheard?: true; rates: Parameters<typeof readFacts>[0]['rates'] } | null = null;
  const ratesOf = (owner: string, waits: boolean) => {
    // Whoever waits for a review isn't told what an earlier question didn't hear.
    if (paid?.owner === owner && Date.now() < paid.until && !(waits && paid.unheard)) return paid.rates;
    const rates = soonFrom(venue())
      .feeTier(owner)
      .then((answer) => {
        if (!answer.ok && paid?.rates === rates) paid = { ...paid, until: Date.now() + RATES_AGAIN_MS, unheard: true };
        return answer.ok ? (answer.data.value.account ?? null) : null;
      });
    paid = { owner, until: Date.now() + RATES_MS, rates };
    return rates;
  };

  const nobody = (): Refusal | null =>
    !acting().owner
      ? { refused: 'next.no_wallet', words: 'Connect your trading wallet first.' }
      : !status()
        ? { refused: 'next.exchange_away', words: EXCHANGE_AWAY }
        : null;

  /** How many reads of a market are on their way. */
  const underway = new Map<string, number>();
  /** When a market was asked for last, for a figure on a screen. */
  const glanced = new Map<string, number>();
  /**
   * `glance`: for a figure on a screen. A review and a send never share an answer; the markets of one press do. `again`: its time came and
   * nobody waits for it, so it goes out with the page's other reads.
   */
  const read = async (market: string, glance: boolean | 'again' | Reads = false, hears?: (facts: Facts) => void, checkLeverage = false) => {
    const up = status();
    const { owner } = acting();
    if (!owner || !up) return { ok: false as const, refusal: nobody()! };
    const asked = Date.now();
    const show = (facts: Facts) => {
      known.set(market, facts);
      // Somebody with an order that waits may pull it at any moment.
      if (facts.orders.length > 0 || isCoin(facts)) void bringRarer().catch(() => undefined);
      began.set(market, asked);
      const n = looks.read();
      looks.set({ is: 'known', value: n.is === 'known' ? n.value + 1 : 1, at: Date.now() });
    };
    if (glance === true || glance === 'again') glanced.set(market, asked);
    const stood = stands(owner);
    // The first figures don't wait for what only a review needs, and neither does what is open where nobody knew it any more.
    const early = (facts: Facts) => {
      const had = known.get(market);
      if (stands(owner) !== stood) return;
      const { status, best, capBps, positions, orders, summary, leverage, saidAt, at } = facts;
      // The market can stop or recover between review and send. Only the account's own rates still await a reply.
      const now =
        had?.owner === owner
          ? {
              ...had,
              status,
              market: {
                ...facts.market,
                makerFeeBps: facts.market.makerFeeBps.known ? facts.market.makerFeeBps : had.market.makerFeeBps,
                takerFeeBps: facts.market.takerFeeBps.known ? facts.market.takerFeeBps : had.market.takerFeeBps,
              },
              best,
              capBps,
              positions,
              orders,
              summary,
              leverage,
              saidAt,
              at,
            }
          : facts;
      // A close uses this read’s fee answer, never the approval cached beside yesterday’s position.
      hears?.({ ...now, feeAllowed: facts.feeAllowed, feeAgreed: facts.feeAgreed });
      if (had?.owner !== owner || !speaks(began.get(market) ?? 0)) show(now);
    };
    underway.set(market, (underway.get(market) ?? 0) + 1);
    const answer = await readFacts(
      {
        ...(typeof glance === 'object'
          ? glance
          : glance
            ? { venue: once(venue(), owner), api: once(api(), owner) }
            : { venue: soonFrom(venue()), api: soonFrom(api()) }),
        status: up,
        owner,
        checkLeverage,
        rates: ratesOf(owner, glance !== true && glance !== 'again'),
      },
      market,
      early,
      glance === 'again' ? inCompany() : undefined,
    ).finally(() => underway.set(market, underway.get(market)! - 1));
    // Another account came to stand there meanwhile: these figures may be of both.
    if (stands(owner) !== stood) return { ok: false as const, refusal: ANOTHER_ACCOUNT };
    if (answer.ok) {
      silent.delete(market);
      show(answer.facts);
    } else if (answer.refusal.refused !== 'next.market_unknown') {
      silent.add(market);
      if (doubts.size > 0) looks.set({ is: 'known', value: Date.now(), at: Date.now() });
    }
    return answer;
  };

  /** What is open and what rests there now. What only a review needs, such as a permission, isn't waited for. */
  const look = async (market: string) => {
    const heard: { first?: (now: { readonly ok: true; readonly facts: Facts }) => void } = {};
    const first = new Promise<{ readonly ok: true; readonly facts: Facts }>((resolve) => (heard.first = resolve));
    return Promise.race([read(market, false, (facts) => heard.first?.({ ok: true, facts })), first]);
  };

  /** Trades that began before the account's own reads: read once, and kept for as long as the position is the same one. */
  const older = new Map<string, { asked: number; sum: SoFar | null }>();
  const olderKey = ({ owner, market }: Facts) => `${owner} ${stands(owner)} ${market.symbol}`;
  const withSums = (facts: Facts): Facts => {
    const position = positionIn(facts);
    const sum = position && (stillOf(soFar?.(facts.market.symbol), position) ?? stillOf(older.get(olderKey(facts))?.sum, position));
    return sum ? { ...facts, soFar: sum } : facts;
  };
  const readSums = async (facts: Facts): Promise<Facts> => {
    const position = positionIn(facts);
    const known = withSums(facts);
    if (!position || known.soFar) return known;
    const key = olderKey(facts);
    // Without it a figure is missing, never the order.
    const sum = await readSoFar(venue(), facts.owner, position).catch(() => null);
    older.set(key, { asked: Date.now(), sum });
    return withSums(facts);
  };

  /** What a trade with its own margin holds, asked again for as long as somebody looks at a change of it. */
  const own = new Map<string, { asked: number; now: Facts['ownMargin'] }>();
  const withMargin = (facts: Facts): Facts => {
    const last = own.get(olderKey(facts));
    return last && last.now !== undefined ? { ...facts, ownMargin: last.now } : facts;
  };
  const readMargin = async (facts: Facts): Promise<Facts> => {
    if (positionIn(facts)?.marginMode !== 'isolated') return facts;
    const key = olderKey(facts);
    const answer = await venue()
      .isolatedMargin(facts.owner, { symbol: facts.market.symbol })
      .catch(() => null);
    own.set(key, { asked: Date.now(), now: answer?.ok ? answer.data.value : null });
    return withMargin(facts);
  };

  /** The market an order rests in, as far as anything read here knows. */
  const placeOf = (id: string, orders: readonly VenueOrder[] = []): MarketId | null =>
    [orders, whole?.()?.orders ?? [], ...[...known.values()].map((facts) => facts.orders)]
      .flat()
      .find((o) => id === o.venueClientOrderId || id === o.venueOrderId)?.symbol ?? null;
  const marketOf = (draft: Draft): MarketId | null =>
    'market' in draft && draft.market ? draft.market : draft.do === 'change order' ? placeOf(draft.orderId) : null;

  /** What was read last about a market. Another wallet's figures are never this one's. */
  const lastOf = (market: string): Facts | null => {
    const last = known.get(market);
    return last && last.owner === acting().owner ? withShown(market, last) : null;
  };
  /** A look may share an answer that is SHARED_MS old. Only for what a screen says: a review and a send ask the exchange themselves. */
  const withShown = (market: string, facts: Facts): Facts => {
    const older = (what: Allow) => (began.get(market) ?? 0) <= (shownAt?.(what, facts.owner) ?? -Infinity) + SHARED_MS;
    const [fee, stops] = [facts.feeAllowed === false && older('fee'), facts.stopsAllowed === false && older('stops')];
    // What they agreed to before is over with a newer yes.
    const agreed = fee ? { feeAllowed: true, feeAgreed: undefined } : {};
    return fee || stops ? { ...facts, ...agreed, stopsAllowed: stops || facts.stopsAllowed } : facts;
  };
  /** The same for a figure on a screen, which is read again for as long as somebody looks. */
  const glanceAt = (market: string): Facts | null => {
    const asked = glanced.get(market);
    looked.set(market, Date.now());
    // A list of many markets asks for the first few at once, and for the others in their turn (`start`).
    const free = () => [...underway.values()].reduce((sum, one) => sum + one, 0) < AT_ONCE;
    if (asked === undefined || (!speaks(asked) && free())) void read(market, true);
    return lastOf(market);
  };
  const withAgreed = (facts: Facts | null): Facts | null =>
    facts?.feeAllowed === null ? { ...facts, feeAllowed: feeAgreed?.(facts.owner) ?? null } : facts;
  /**
   * What is open and what rests, from whoever was told last: the read of this market, or the account's own, which come every other second. `sure`: one of
   * them still speaks for now. Without that nobody is told that something is there, or that it isn't.
   */
  const openNow = (market: string, facts: Facts): { readonly facts: Facts; readonly sure: boolean } => {
    const now = whole?.();
    const newer = now?.at != null && now.at > facts.saidAt && now.positions && now.orders;
    return {
      facts: newer ? { ...facts, positions: now.positions!, orders: now.orders! } : facts,
      // what is owned of a coin stands in neither list
      sure: (!!newer && !tradesCoins(market)) || speaks(began.get(market) ?? 0),
    };
  };
  /** The markets whose newest read failed, and since when each has nothing that speaks for now ('' is all of them together). */
  const silent = new Set<string>();
  const doubts = new Map<string, { readonly since: number; readonly seen: number }>();
  /**
   * What is open isn't sure at this moment. The figures stay where they are, and it is being checked: nobody is told that something isn't there. An exchange
   * that doesn't answer never stands in the way of a close, so then it says how it was, and the review asks once more.
   */
  const doubted = (from: Preview, market: string | null): Preview => {
    const [now, had] = [Date.now(), doubts.get(market ?? '')];
    const since = had && now - had.seen < LOOKED_AT_MS ? had.since : now;
    doubts.set(market ?? '', { since, seen: now });
    const say = (words: string, more: Partial<Problem> = {}): Problem => ({ field: 'market', words, weight: 'stops', ...more });
    if (!(market ? silent.has(market) : silent.size > 0) && now - since < CHECK_MS) {
      const checking = `Checking what is open${market ? ` in ${coinOf(market)}` : ''}.`;
      // A change of margin names no size, and its limit is asked for by itself. Its review reads the trade again, so nobody waits for this one (#21095).
      if (from.ownMargin) return { ...from, problems: [...from.problems, say(checking, { reading: true, weight: 'warns' })] };
      return { ...from, problems: [say(checking, { reading: true })] };
    }
    const unread = "Your account can't be read right now.";
    if (from.problems.some((one) => one.weight === 'stops')) return { ...from, problems: [say(unread)] };
    const at = market ? known.get(market)?.at : undefined;
    const last = at === undefined ? 'These are its last figures.' : `This is how it was at ${clock(at)}.`;
    return { ...from, problems: [...from.problems, say(`${unread} ${last}`, { weight: 'warns' })] };
  };
  const newest = (): Facts | null => [...known.keys()].map(lastOf).reduce((a, b) => (a && (!b || a.at >= b.at) ? a : b), null);

  const unread = (market: string | null = null): Preview => {
    const now = standing?.(market) ?? NOTHING;
    return { ...EMPTY, before: now, after: now };
  };
  const stopped = (from: Preview, { words }: Refusal): Preview => ({
    ...from,
    problems: [{ field: 'market', words, weight: 'stops' }],
  });

  /** Applies a live unexpired hold from the screen's rules so preview never enables Review while the footer says stopped, without erasing a hold read in facts. */
  const withRule = (facts: Facts): Facts => {
    const met = ownRule?.() ?? null;
    return met?.holds && met.rule !== 'count' && met.until > Date.now()
      ? met === facts.ownRule
        ? facts
        : { ...facts, ownRule: met }
      : facts;
  };

  /** The last step before a screen: the parts of several targets come to the figure for all of them, also once they were brought to dollars. */
  const inCents = (then: Preview): Preview => (then.targets ? { ...then, targets: partsInCents(then.targets) } : then);
  /** What a draft would do, as a person reads it: every amount in dollars. */
  const preview = (draft: Draft): Preview => asRead(draft, reckoned(draft));
  /**
   * What a draft would do in the coin that its market's list counts in, as the exchange reckons it. For what is worked out further beside the exchange's own
   * figures of that list; `asRead` then makes it what a person reads. One press for several markets is in dollars from the start.
   */
  function asRead(draft: Draft, then: Preview): Preview {
    if (isWide(draft)) return then;
    const market = marketOf(draft);
    const facts = market ? lastOf(market) : null;
    // Nothing is read of that market yet, and its account's figures are of its list alone.
    const rate = facts ? rateIn(facts.market) : market && then.before.apart ? deps.rate?.(market, '') : undefined;
    return inCents(rate === undefined || rate === '1' ? then : previewInDollars(then, rate));
  }
  function reckoned(draft: Draft): Preview {
    if (isWide(draft)) {
      const wide = previewWide(draft);
      if (whole?.()?.at === null) return doubted(wide, null);
      doubts.delete('');
      return wide;
    }
    const market = marketOf(draft);
    const last = market ? withAgreed(glanceAt(market)) : null;
    if (!last || !market) {
      const now = whole?.();
      if (market || draft.do !== 'change order' || !now?.orders) return unread(market);
      return now.at === null ? doubted(unread(), null) : stopped(unread(), refusal('next.no_such_order', 'That order is no longer open.'));
    }
    const sameSummary = whole?.()?.summary ?? null;
    const synced = withRule(sameSummary ? { ...last, summary: behindMarket(sameSummary, market) } : last);
    if (!ABOUT_OPEN.has(draft.do)) return previewOf(draft, market, synced);
    const { facts, sure } = openNow(market, synced);
    if (!sure) return doubted(previewOf(draft, market, facts), market);
    doubts.delete(market);
    return previewOf(draft, market, facts);
  }
  /**
   * A new trade that names no leverage goes at the one on the ticket, whichever screen or waiting order it comes from: a fresh market is set to its
   * highest at the exchange, and nobody chose that. What adds to an open trade keeps the leverage of that trade.
   */
  function withUsual(draft: Draft, facts: Facts): Draft {
    if ((draft.do !== 'open' && draft.do !== 'ladder') || draft.leverage !== undefined || (draft.do === 'open' && draft.closesOnly))
      return draft;
    if (!usual || positionIn(facts) || tradesCoins(facts.market.symbol)) return draft;
    const { leverage, marginMode } = usual(facts.market, facts.leverage);
    const mode = draft.marginMode ?? marginMode;
    return { ...draft, leverage, ...(mode ? { marginMode: mode } : {}) };
  }
  /** These are live while the preview is open. Never wait on an extra request to get out. */
  function localSpreads(owner: string | null, draft: Draft): Schedules['spreads'] {
    if (!['protect', 'close', 'flip', 'close all', 'protect all', 'cancel', 'leave', 'change order'].includes(draft.do)) return undefined;
    if (!owner || !deps.spreads || !status()?.spreads) return undefined;
    const { current, doubt } = spreadsIn(deps.spreads.read());
    return { rows: current.filter((one) => one.spread.owner === owner), doubt };
  }

  function previewOf(asked: Draft, market: string, facts: Facts): Preview {
    const draft = withUsual(asked, facts);
    const summed = withSums({ ...facts, overTime: overTime?.shown(), spreads: localSpreads(facts.owner, draft) });
    if (SUMMED.has(draft.do)) {
      const last = older.get(olderKey(facts));
      if (!summed.soFar && positionIn(facts) && Date.now() - (last?.asked ?? 0) > SUMS_AGAIN_MS) {
        older.set(olderKey(facts), { asked: Date.now(), sum: last?.sum ?? null });
        void readSums(facts).then((now) => (now.soFar ? looks.set({ is: 'known', value: Date.now(), at: Date.now() }) : undefined));
      }
    }
    if (draft.do === 'margin' && !facts.partial) {
      const last = own.get(olderKey(facts));
      if (positionIn(facts)?.marginMode === 'isolated' && Date.now() - (last?.asked ?? 0) > LOOK_MS) {
        own.set(olderKey(facts), { asked: Date.now(), now: last?.now });
        void readMargin(facts).then(() => looks.set({ is: 'known', value: Date.now(), at: Date.now() }));
      }
      return judged(draft, withMargin(facts));
    }
    return atMost(draft, judged(draft, summed, depth?.(market)));
  }

  function judged(asked: Draft, read: Facts, seen?: Depth | null): Preview {
    const facts = rated(read);
    const sized = inCoin(asked, facts);
    // Everything else about it is judged all the same: it only has no size.
    const unsized = 'refused' in sized ? sized : null;
    const draft =
      'refused' in sized
        ? ({ ...(asked as Extract<Draft, { do: 'open' | 'ladder' }>), size: { in: 'base', amount: '0' } } as Draft)
        : sized;
    // What stops these still leaves figures to show.
    const offered = ({ problems, preview: figures }: Pick<Judged<unknown>, 'problems' | 'preview'>): Preview => ({
      ...figures,
      // Asked for and not given: why stands where it was asked for, or the button seems to do nothing. Our fee is told and agreed to in the
      // review, like trading itself, and not on every figure of an idea before it.
      problems: problems
        .map((one) => (unsized && one.code === 'next.size_missing' ? { ...one, code: NO_RATE, words: unsized.words } : one))
        .filter(({ allow }) => !allow?.includes('fee'))
        .map(({ allow, ...problem }) =>
          allow && offer
            ? { ...problem, words: whyNot?.(allow) ?? problem.words + (makesRoom?.(allow) ?? ''), next: offer(allow) }
            : problem,
        ),
    });
    const coin = ofCoin(draft, facts);
    if ((coin || isRarer(draft)) && !rarerNow()) {
      // Its figures stand as soon as the arithmetic is here. A line that dropped is asked again at the next look.
      void bringRarer().then(
        () => looks.set({ is: 'known', value: Date.now(), at: Date.now() }),
        () => undefined,
      );
      return unread(facts.market.symbol);
    }
    if (coin) return offered(rarerNow()!.judgeCoin(coin, facts));
    if (draft.do === 'close') return judgeClose(draft, facts).preview;
    if (draft.do === 'protect') return judgeProtect(draft, facts).preview;
    if (draft.do === 'margin') return judgeMargin(draft, facts).preview;
    if (draft.do === 'open') return offered(judgeOpen(draft, facts, seen));
    if (draft.do === 'ladder') return offered(rarerNow()!.judgeLadder(draft, facts));
    const planned = planOf(draft, facts, seen);
    return planned.ok ? planned.plan.preview : stopped(blank(facts), planned.refusal);
  }

  function previewWide(draft: Wide): Preview {
    const last = newest();
    const there = whole?.() ?? (last && { positions: last.positions, orders: last.orders, listed: null });
    if (!there) return unread();
    if (isRarer(draft) && !rarerNow()) {
      void bringRarer().then(
        () => looks.set({ is: 'known', value: Date.now(), at: Date.now() }),
        () => undefined,
      );
      return unread();
    }
    const now = { ...there, overTime: overTime?.shown(), spreads: localSpreads(acting().owner, draft) };
    const ones = onesOf(draft, now);
    if ('refused' in ones) return stopped(unread(), ones);
    const each = ones.map((one) => ({ one, facts: withAgreed(glanceAt(one.market)) }));
    const plans: Plan[] = [];
    const turned: Turned[] = [];
    let quote = '';
    let status: Facts['status'] | undefined;
    for (const { one, facts } of each) {
      if (!facts) return unread();
      quote ||= facts.market.quoteAsset;
      status ??= facts.status;
      // One market may have been read a while before the other: what is open and what rests is the same moment for all.
      const is = rated(
        withSums({
          ...facts,
          overTime: now.overTime,
          spreads: now.spreads,
          positions: now.positions ?? facts.positions,
          orders: now.orders ?? facts.orders,
        }),
      );
      const planned = planOf(one, is);
      if (planned.ok) plans.push(shownPlan(planned.plan, is));
      else turned.push({ market: one.market, why: planned.refusal });
    }
    if (draft.do === 'cancel' && plans.length === 1 && turned.length === 0) return plans[0]!.preview;
    const said = together(draft, now, plans, turned, quote, status);
    return 'refused' in said ? stopped(unread(), said) : said.preview;
  }

  /** What has to go into a trade, or can come out of it, for the exchange to close it by force at this price. */
  const marginFor = (market: string, price: string): ReturnType<typeof marginTo> => {
    const facts = lastOf(market);
    return facts && marginTo(rated(withMargin(facts)), price);
  };

  /** What a draft would do once `market` stands at this price, by the rules of its review. Today's order book says nothing about then. */
  function previewAt(draft: Draft, market: string, price: string): Preview {
    const now = preview(draft);
    const facts = known.get(market);
    if (marketOf(draft) !== market || !facts || facts.owner !== acting().owner) return now;
    return asRead(
      draft,
      judged(
        withUsual(draft, facts),
        withRule(withSums({ ...shifted(facts, price), overTime: overTime?.shown(), spreads: localSpreads(facts.owner, draft) })),
      ),
    );
  }

  type Ready = { readonly ok: true; readonly made: Omit<Made, 'id' | 'left'>; readonly facts: Facts; readonly from: number | null };

  async function readPieces(): Promise<Pieces> {
    try {
      return await overTime?.now();
    } catch {
      return null;
    }
  }

  /** One market's part of a press: judged on what is true now, by our own rules, our service and the exchange. */
  async function prepare(
    asked: Draft,
    market: string,
    reads?: Reads,
    shared?: Schedules,
  ): Promise<Ready | { readonly ok: false; readonly refusal: Refusal; readonly quote?: string }> {
    const no = (why: Refusal, facts?: Facts) => ({ ok: false as const, refusal: why, quote: facts?.market.quoteAsset });
    let draft = asked;
    const isBare = closesBare(draft);
    const cant = isBare ? bareCant(draft) : null;
    if (cant) return no(cant);
    if (draft.do !== 'close') await tidied(market);
    const { owner } = acting();
    const stood = owner ? stands(owner) : 0;
    const all = closesAll(draft);
    const does = doesOf(draft);
    let turn = 0;
    try {
      const mine = book();
      const held = mine?.of(market);
      if (held && inTheWay(held, draft)) return no(heldBack(held));
      // It was lost, and it did arrive: said once before the same goes out again, here or by a screen that showed it.
      const unsaid = () => (all || does === 'other' ? null : mine?.unsaid('next', { market, does, review: '' }));
      let late = unsaid();
      while (late && heard(late)) late = unsaid();
      if (late) {
        tellHolds();
        return no(arrived({ ...late, words: toldNow(late) }));
      }
      turn = mine?.turn(market) ?? 0;
    } catch {
      return no(UNREADABLE);
    }
    const pieces = !shared && (draft.do === 'close' || draft.do === 'protect') ? readPieces() : undefined;
    const read = await readFor(draft.do === 'close', market, reads);
    if (!read.ok) return no(read.refusal);
    const { from } = read;
    const spreads = shared ? shared.spreads : localSpreads(read.facts.owner, draft);
    if (shared || pieces || spreads) read.facts = { ...read.facts, overTime: shared ? shared.overTime : await pieces, spreads };
    draft = withUsual(draft, read.facts);
    // A close whose account can't be read doesn't wait for another read, and one of several markets doesn't either.
    // Without them a figure is missing, never the order: they aren't waited for longer than that.
    const summed =
      (SUMMED.has(draft.do) && from === null && !reads ? await within(readSums(read.facts), WAITS_MS) : null) ?? withSums(read.facts);
    // The rate is read once: what was typed is sized by it, and the review says its dollars by it.
    const facts = rated(draft.do === 'margin' ? await readMargin(summed) : summed);
    // What it would leave free and set aside is said before a trade is opened, and never as a blank that the next moment fills.
    const needed = unreadOpening(draft, facts);
    if (needed) return no(needed, facts);
    if (isRarer(draft) || ofCoin(draft, facts)) await bringRarer().catch(() => undefined);
    // Its targets can't be set anew for what stays, so they stay as they are: they can't close more than is open.
    const takesBack = draft.do === 'cancel' && acting().session()?.closesByWallet === true;
    const planned = planOf(
      draft,
      isBare ? { ...facts, status: { ...facts.status, severalTargets: false } } : takesBack ? { ...facts, setsNone: true } : facts,
      depth?.(market),
    );
    if (!planned.ok) return no(planned.refusal, facts);
    let { plan } = planned;
    if (isBare) {
      const [before, after] = [plan.preview.before.free, plan.preview.after.free].map((one) => dec(one));
      const back =
        before && after && after > before ? `About ${cents(str(sub(after, before)))} ${paidIn(facts.market)} comes free again. ` : '';
      const words = `${plan.words} ${back}${onlyThis()}`;
      plan = { ...plan, words, steps: plan.steps.filter((step) => step.do === 'order' || step.do === 'sweep') };
    }
    if (takesBack && takesExit(plan, facts)) return no(freezeUnread() ? TRADING_FIRST : EXITS_STAY, facts);
    const fee = feeRefusal(plan, facts);
    if (fee) return no(fee, facts);
    let judgedAt: string | null = null;
    if (draft.do === 'move orders') {
      const judged = await judgeMoves(draft, plan, facts);
      if ('refused' in judged) return no(judged, facts);
      ({ plan, judgedAt } = judged);
    } else if (draft.do === 'ladder') {
      const judged = await judgeEach(plan, facts);
      if ('refused' in judged) {
        if (judged.refused !== PAST_END || draft.stop !== 'none' || draft.cover !== 'as meant') return no(judged, facts);
        // As for one order: nobody chose that stop, so the ladder is the one that was written, and hears why.
        const bare = await prepare({ ...draft, cover: 'no' }, market, reads);
        return bare.ok ? { ...bare, made: withWhy(bare.made, judged.words) } : bare;
      }
      ({ judgedAt } = judged);
    } else if (draft.do === 'leverage') {
      const held = positionIn(facts);
      if (held) {
        const ask = { symbol: facts.market.symbol, leverageBps: Number(draft.leverage) * 10_000, marginMode: draft.marginMode };
        const reply = await venue().leverageChange(facts.owner, ask);
        if (!reply.ok && reply.code !== 'trade.venue.not_offered') {
          if (reply.code === 'trade.venue.venue_rejected' || reply.code === 'trade.venue.insufficient_balance')
            return no(refusedAs(reply), facts);
          return no(
            { refused: 'next.leverage_unread', words: 'The margin change could not be checked. Nothing was sent. Try again.' },
            facts,
          );
        }
        // When the venue doesn't publish this preview, the figures stay unknown.
        if (reply.ok) {
          const v = reply.data.value;
          const before = dec(v.marginNow),
            after = dec(v.marginAfter);
          // The venue's cross margin can move between snapshots. Compare the signed change within its own snapshot.
          if (
            v.symbol !== ask.symbol ||
            v.leverageBps !== ask.leverageBps ||
            v.marginMode !== ask.marginMode ||
            dec(v.positionSize) !== dec(held.size) ||
            before === null ||
            after === null ||
            sub(after, before) !== dec(v.difference) ||
            (held.marginMode !== 'cross' && before !== dec(held.margin))
          )
            return no(CHANGED, facts);
          plan = { ...plan, preview: leveragePreview(facts, ask, v.difference) };
        }
      }
    } else if (!plan.closes)
      // Our service and the exchange judge a new order too: limits, freezes and what the exchange itself refuses.
      for (const step of plan.steps) {
        if (step.do !== 'order') continue;
        // The parts of one entry are judged as what they are together: where the trade would end is about all of it.
        if (step.rung && step.rung.index > 1) continue;
        const whole = step.rung && plan.preview.size ? { ...step.intent, amount: plan.preview.size } : step.intent;
        const judged = await venue().preview(facts.owner, whole);
        if (!judged.ok)
          return no(
            { ...notSent({ kind: 'refused', code: judged.code, message: judged.message, beforeWallet: true })!, ...unheard(judged) },
            facts,
          );
        judgedAt = judged.data.asOf;
        const said = asExchange(plan, step, judged.data.value);
        if ('refused' in said && said.refused === PAST_END && draft.do === 'open' && draft.stop === 'none' && draft.cover === 'as meant') {
          // Nobody chose that stop, and the exchange says it can't stand there: the order is the one that was written, and hears why.
          const bare = await prepare({ ...draft, cover: 'no' }, market, reads);
          return bare.ok ? { ...bare, made: withWhy(bare.made, said.words) } : bare;
        }
        if ('refused' in said) return no(said, facts);
        plan = said;
      }
    const full = await noRoom(plan, facts);
    if (full) return no(full, facts);
    return {
      ok: true,
      made: { draft, plan, words: plan.words, turn, owner: owner!, stands: stood, judgedAt, readAt: facts.at },
      facts,
      from,
    };
  }

  /** Every new order of a move, judged by our service and the exchange. One that they refuse, or that the exchange would
   * close by force before its stop, stays where it is and is named. */
  async function judgeMoves(
    draft: Extract<Draft, { do: 'move orders' }>,
    plan: Plan,
    facts: Facts,
  ): Promise<{ plan: Plan; judgedAt: string | null } | Refusal> {
    const orders = plan.steps.flatMap((step) => (step.do === 'order' && step.moves ? [{ id: step.moves.id, step }] : []));
    const answers = await Promise.all(orders.map(({ step }) => venue().preview(facts.owner, step.intent)));
    const turned = new Map<string, string>();
    let judgedAt: string | null = null;
    for (const [i, answer] of answers.entries()) {
      if (!answer.ok) {
        const why = notSent({ kind: 'refused', code: answer.code, message: answer.message, beforeWallet: true })!;
        turned.set(orders[i]!.id, why.words);
        continue;
      }
      const early = endsFirst(orders[i]!.step, answer.data.value);
      if (early) turned.set(orders[i]!.id, early.words);
      if (judgedAt === null || Date.parse(answer.data.asOf) < Date.parse(judgedAt)) judgedAt = answer.data.asOf;
    }
    if (turned.size === 0) return { plan, judgedAt };
    // Its plan was made with the same file a moment ago.
    const planned = rarerNow()!.planMoves(draft, facts, turned);
    return planned.ok ? { plan: planned.plan, judgedAt } : planned.refusal;
  }

  /**
   * Every order of a ladder, judged by our service and the exchange before the first of them leaves: one that they refuse, or that the exchange would
   * close by force before its stop, refuses all of it by its name. Their answers are about one order each, so the figures stay those of the ladder.
   * `judgedAt`: the earliest of them, so that no order signed since could be sent a second time.
   */
  async function judgeEach({ steps }: Plan, facts: Facts): Promise<{ judgedAt: string | null } | Refusal> {
    const orders = steps.flatMap((step) => (step.do === 'order' && step.rung ? [{ step, name: rungName(step.rung) }] : []));
    // The exchange answers for the account as it is: where another leverage is set first, where it would close this one it can't say yet.
    const asItIs = steps.every((step) => step.do === 'order' || (step.do === 'act' && step.gone.length > 0));
    const answers = await Promise.all(orders.map(({ step }) => venue().preview(facts.owner, step.intent)));
    let judgedAt: string | null = null;
    for (const [i, answer] of answers.entries()) {
      const { step, name } = orders[i]!;
      if (!answer.ok) {
        const why = notSent({ kind: 'refused', code: answer.code, message: answer.message, beforeWallet: true })!;
        return { ...why, words: `${name}: ${why.words}`, ...unheard(answer) };
      }
      const early = asItIs ? endsFirst(step, answer.data.value) : null;
      if (early) return early;
      if (judgedAt === null || Date.parse(answer.data.asOf) < Date.parse(judgedAt)) judgedAt = answer.data.asOf;
    }
    return { judgedAt };
  }

  /**
   * An order that takes the place of another counts as a new one for somebody's own limit on new orders, and so does each of several in one press. The
   * service would only say so once the old one is gone, or once the first of them stands, so it is asked before anything goes.
   */
  async function noRoom({ steps }: Plan, { owner }: Facts): Promise<Refusal | null> {
    const fresh = steps.filter((step) => step.do === 'order' && !step.intent.reduceOnly);
    const ladder = fresh.some((step) => step.rung);
    const count = ladder ? fresh.length : fresh.filter((step) => step.do === 'order' && step.replaces).length;
    if (count === 0) return null;
    const limit = await api().call(TRADE_LIMIT_GET, { owner });
    const terms = limit.ok ? limit.data.active : null;
    if (limit.ok && terms?.mode !== 'blocking') return null;
    const placed = limit.ok ? limit.data.counted : null;
    if (!terms || !placed)
      return refusal(
        'next.count_unread',
        `Your own limit on new orders can't be read right now, so nothing is ${ladder ? 'sent' : 'changed'}. Try again in a moment.`,
      );
    const room = [
      { left: terms.perHour === null ? null : terms.perHour - placed.hour.count, when: 'this hour' },
      { left: terms.perDay === null ? null : terms.perDay - placed.day.count, when: 'today' },
    ];
    const short = room.find((one) => one.left !== null && one.left < count);
    if (!short) return null;
    const left = Math.max(0, short.left!);
    return refusal(
      'trade.trade_limit_reached',
      `Your own limit leaves room for ${left === 0 ? 'no new order' : `${left} new order${left === 1 ? '' : 's'}`} ${short.when}, and ${count === 1 ? 'a changed one counts' : `each of these ${count} counts`} as new.`,
    );
  }

  /** The old stop doesn't go along, and this is why. */
  function withWhy<T extends { readonly plan: Plan; readonly words: string }>(made: T, why: string): T {
    const { cover } = made.plan.preview;
    if (!cover) return made;
    const plan = { ...made.plan, preview: { ...made.plan.preview, cover: { ...cover, why } }, words: `${made.plan.words} ${why}` };
    return { ...made, plan, words: plan.words };
  }

  /** What a market's review shows in dollars where its list counts in another coin. What is sent stays as it was reckoned. */
  const rateIn = (market: Facts['market']): string | null | undefined => {
    const coin = otherDollar(market);
    return coin === null ? undefined : (deps.rate?.(market.symbol, coin) ?? null);
  };
  const rated = (facts: Facts): Facts => {
    const rate = rateIn(facts.market);
    return { ...facts, ...(slips ? { slips: slips() } : {}), ...(rate === undefined ? {} : { rate }) };
  };
  const shownPlan = (plan: Plan, { rate }: Facts): Plan => (rate === undefined ? plan : planInDollars(plan, rate));
  /** What the person reads and confirms. Only what this makes can be sent. */
  function seal(
    draft: Draft,
    each: readonly Ready[],
    { preview, words, wide, turned, stood }: { preview: Preview; words: string; wide: boolean; turned?: readonly Turned[]; stood?: Stood },
  ): Reviewed {
    const changed = lastReviews.since(draft, each, turned);
    const from = each.reduce<number | null>(
      (first, one) => (one.from !== null && (first === null || one.from < first) ? one.from : first),
      null,
    );
    // Two tabs can review the same market on the same tick. The shared book needs a distinct name for each review.
    const name = `${wide ? 'all' : each[0]!.made.plan.market}-${PAGE}-${Date.now().toString(36)}-${++reviews}`;
    const said = from === null ? words : `${words} Your account can't be read right now: this is how it was at ${clock(from)}.`;
    const until = Date.now() + REVIEW_MS;
    const { rate } = wide ? {} : each[0]!.facts;
    const figures = wide ? preview : atMost(draft, preview);
    const shownFigures = inCents(rate === undefined ? figures : previewInDollars(figures, rate));
    const reviewed = frozen({
      id: name,
      draft,
      preview: structuredClone(shownFigures),
      words: said,
      // Counted from here, where it is shown, and not from when its reading began: a slow answer took that time from whoever reads it.
      until,
      ...(each.every(({ made: { plan } }) => plan.closes && !tradesCoins(plan.market)) ? { goesUntil: until + CLOSE_GOES_MS } : {}),
      ...(changed.length > 0 ? { changed } : {}),
    }) as Reviewed;
    made.set(reviewed, {
      wide,
      ...(stood ? { stood } : {}),
      each: each.map((one) => ({
        ...one.made,
        ...(wide ? { id: `${name}.${one.made.plan.market}` } : { id: name, words: said }),
        left: null,
      })),
    });
    return reviewed;
  }

  async function review(asked: Draft): Promise<Reviewed | Refused> {
    // Fixed here: what a screen does to its own draft afterwards changes nothing that was reviewed.
    const draft = frozen(structuredClone(asked));
    // On a new phone or browser nothing can be sent until its wallet allowed it once: said here with the step that gives it, and never only
    // after somebody pressed to send. A preview stays free of it, because the figures of a trade that is only tried out are right without it.
    if (await mayNotTrade(asked)) {
      if (await frozenNow?.()) return frozenFirst(draft, status());
      const first = lacksFee?.() && surelyWaitsForFee(draft) ? bothFirst(status(), asksThem?.() ?? false, true) : TRADING_FIRST;
      return offeredWith(first);
    }
    if (isWide(draft)) return reviewWide(draft);
    let market = marketOf(draft);
    if (!market && draft.do === 'change order') {
      const why = nobody();
      if (why) return offeredWith(why);
      const open = await venue().openOrders(acting().owner!);
      if (!open.ok) return offeredWith(refusedAs(open));
      market = placeOf(draft.orderId, open.data.value);
      if (!market) return refusal('next.no_such_order', 'That order is no longer open.');
    }
    if (!market) return { refused: 'next.no_market', words: 'Pick a market first.' };
    const one = await prepare(draft, market);
    if (one.ok) return seal(draft, [one], { ...one.made.plan, wide: false });
    return offeredWith(one.refusal);
  }
  /** A close doesn't wait for that answer: where nobody knows, sending finds out before anything is signed. */
  const mayNotTrade = async (draft: Draft): Promise<boolean> => {
    const asked = Promise.resolve(tradingFirst?.() ?? false);
    if (draft.do !== 'close' && draft.do !== 'close all' && draft.do !== 'cancel') return asked;
    const lacks = draft.do === 'cancel' ? await asked : !!(await within(asked, WAITS_MS));
    if (draft.do === 'close' && tradesCoins(draft.market)) return lacks;
    return !(await closesByWallet?.(lacks)) && lacks;
  };
  /** A close that the wallet signs by itself. It also takes back what still waits, but sets and moves nothing: that needs a key, and a freeze gives none. */
  const closesBare = (draft: Draft): boolean =>
    draft.do === 'close' && !tradesCoins(draft.market) && acting().session()?.closesByWallet === true;
  const freezeUnread = (): boolean => acting().session()?.freezeUnread === true;
  /** Only where it is known to be frozen does it say so. */
  const onlyThis = (): string => (freezeUnread() ? BY_WALLET : ONLY_THIS);
  const bareCant = (draft: Draft): Refusal | null => {
    if (draft.do !== 'close') return null;
    const cant = draft.kind === 'limit' ? ONLY_NOW : draft.stopTo !== undefined || draft.targetTo !== undefined ? ONLY_CLOSES : null;
    return cant && freezeUnread() ? TRADING_FIRST : cant;
  };
  /** Whether this cancel takes the stop or the target of a trade that is open. One that still waits for its entry protects nothing yet. */
  const takesExit = ({ steps }: Plan, facts: Facts): boolean => {
    const gone = new Set(steps.flatMap((step) => (step.do === 'act' ? step.gone : [])));
    return facts.orders.some(
      (o) =>
        o.trigger &&
        !o.waitsForEntry &&
        (gone.has(o.venueClientOrderId ?? '') || gone.has(o.venueOrderId ?? '')) &&
        (tradesCoins(o.symbol) || (o.reduceOnly && positionIn(facts) !== null)),
    );
  };
  /** What stops it, with the step that gives what is missing. */
  function offeredWith(refusal: Refusal): Refused {
    const { allow, passes: _, ...why } = refusal;
    if (!allow || !offer) return passes(refusal) ? { ...why, again: true } : why;
    const no = whyNot?.(allow);
    const words = why.words + (makesRoom?.(allow) ?? '');
    return { ...why, words: no ? `${no} ${words}` : words, next: offer(allow) };
  }

  /** One press for several markets, all judged on one reading. A market that refuses is named and never stops the others. */
  async function reviewWide(draft: Wide): Promise<Reviewed | Refused> {
    const why = nobody();
    if (why) return offeredWith(why);
    const { owner } = acting();
    const reads = oneMoment(owner!);
    const pieces = draft.do === 'cancel' ? undefined : readPieces();
    const asked = Promise.all([reads.venue.positions(owner!), reads.venue.openOrders(owner!), reads.venue.markets()]);
    void asked.catch(() => {});
    const last = whole?.();
    const early = draft.do === 'close all' && last?.at != null && last.positions ? await within(asked, WAITS_MS) : await asked;
    const [positions, orders, markets] = early ?? [];
    const now: Whole = {
      // A close may rest on what was read last: a read that fails or comes late never stops it.
      positions: positions?.ok
        ? positions.data.value
        : draft.do === 'close all'
          ? ((positions ? null : last?.positions) ?? newest()?.positions ?? null)
          : null,
      orders: orders?.ok ? orders.data.value : orders ? null : (last?.orders ?? null),
      listed: markets?.ok ? markets.data.value.map((one) => one.symbol) : markets ? null : (last?.listed ?? null),
      overTime: await pieces,
      spreads: localSpreads(owner, draft),
    };
    const ones = onesOf(draft, now);
    if ('refused' in ones) return offeredWith(ones);
    // One that breaks is one that refuses: it never keeps the others open.
    const broke = () => ({ ok: false as const, refusal: refusal('next.failed', 'That went wrong. Nothing was sent.') });
    const each = await Promise.all(
      ones.map(async (one) => ({ market: one.market, ...(await prepare(one, one.market, reads, now).catch(broke)) })),
    );
    const ready = each.filter((one) => one.ok);
    const turned = each.flatMap((one): Turned[] => (one.ok ? [] : [{ market: one.market, why: one.refusal }]));
    // What has to be allowed is the same for each of them, and is asked for once.
    const asks = ready.length === 0 ? turned.find((one) => one.why.allow) : undefined;
    if (asks) return offeredWith(asks.why);
    // Orders of one market are one cancel, as if that market had been named.
    const [only] = ready;
    if (draft.do === 'cancel' && each.length === 1)
      return only ? seal(draft, [only], { ...only.made.plan, wide: false }) : offeredWith(turned[0]!.why);
    const quote = ready[0]?.facts.market.quoteAsset ?? '';
    const said = together(
      draft,
      now,
      ready.map((one) => shownPlan(one.made.plan, one.facts)),
      turned,
      quote,
      ready[0]?.facts.status,
    );
    if ('refused' in said) return said;
    const isBare = draft.do === 'close all' && acting().session()?.closesByWallet === true;
    return seal(draft, ready, {
      ...said,
      ...(isBare ? { words: `${said.words} ${onlyThis()}` } : {}),
      wide: true,
      turned,
      // What was open then has to be known, else every trade would look like a new one.
      ...(now.positions ? { stood: stoodIn(now.positions) } : {}),
    });
  }

  /** A close waits for one that has no answer, for as long as that is about to be found out. Nothing else stands in the way of closing everything. */
  const inTheWay = ({ does, since }: Held, draft: Draft): boolean =>
    !closesAll(draft) || (does === 'close' && Date.now() - since < CLOSE_HELD_MS);

  /**
   * A close may rest on what was read last: it can only make a position smaller, so neither a read that fails nor one that comes late stops it. What
   * this read already said of the price and the position goes before that: the rest of it, such as a permission, is never waited for. `lets`: only for the
   * last look before it leaves, which is about nothing else. It says whether what was read last lets it go. An older look never turns a close away, say
   * because the prices were gone then: that is for this look alone, and is waited for.
   */
  async function readFor(closes: boolean, market: string, reads?: Reads, lets?: (last: Facts) => boolean, checkLeverage = false) {
    const heard: { facts: Facts | null; first?: () => void } = { facts: null };
    const first = new Promise<null>((resolve) => (heard.first = () => resolve(null)));
    const asked = read(
      market,
      reads,
      (facts) => {
        heard.facts = facts;
        heard.first?.();
      },
      checkLeverage,
    );
    const rests = closes && !tradesCoins(market);
    const now = (facts: Facts) => ({ ok: true as const, facts, from: null });
    const then = (last: Facts) => ({ ok: true as const, facts: last, from: last.at });
    if (rests) {
      void asked.catch(() => {});
      const early = await within(lets ? Promise.race([asked, first]) : asked, WAITS_MS);
      const last = lastOf(market);
      if (!early && !heard.facts && last && Date.now() - last.at < RECENT_MS && (!lets || lets(last))) return then(last);
      if (!early) await Promise.race([asked, first]);
      if (!early && heard.facts) return now(heard.facts);
    }
    const answer = await asked;
    if (answer.ok) return now(answer.facts);
    const last = lastOf(market);
    return rests && last ? then(last) : answer;
  }

  /** `first`: runs when nothing here stands in its way any more, before the last look at the account. What it refuses doesn't go out. */
  function send(reviewed: Reviewed, first?: First, leaves?: Leaves, underway?: Underway): Promise<Outcome> {
    const press = made.get(reviewed);
    if (!press) return Promise.resolve(refused({ refused: 'next.not_reviewed', words: 'Review this first. Nothing was sent.' }));
    press.sending ??= sendPress(reviewed, press, first, leaves, underway);
    return press.sending;
  }

  async function sendPress(
    reviewed: Reviewed,
    { each, wide, stood }: Press,
    first?: First,
    leaves?: Leaves,
    underway?: Underway,
  ): Promise<Outcome> {
    // The one place that asks how old it is: at the press, and never while it is on its way.
    if (Date.now() >= goodUntil(reviewed)) return refused(REVIEW_OLD);
    const reads = wide ? oneMoment(each[0]!.owner) : undefined;
    const press = underway && onePress(underway);
    const answers = await Promise.all(
      each.map((mine) =>
        // Whoever pressed always gets an answer, also when something here breaks: nothing went out, or nobody knows yet.
        toldSoon((says) =>
          inTime(press, (way) => sendOnce(mine, way, says, reads, first, leaves)).catch((why: unknown): Outcome =>
            mine.left === null ? refused(brokeUnsent(why)) : { result: 'unanswered', words: mine.left },
          ),
        ).then((answer) => (answer.result === 'unanswered' ? { ...answer, presses: [mine.id] } : answer)),
      ),
    );
    if (!wide) return answers[0]!;
    const partial = reviewed.draft.do === 'close all' && reviewed.draft.share !== undefined && (dec(reviewed.draft.share) ?? SCALE) < SCALE;
    const closes = partial
      ? []
      : each.flatMap(({ plan }, i) => {
          const answer = answers[i]!;
          return answer.result === 'accepted' && closedAll(plan, answer) ? [{ market: plan.market, orders: answer.orders }] : [];
        });
    // Without it a figure is missing, never the answer.
    const results =
      closes.length > 0
        ? await within(
            readResults(venue(), each[0]!.owner, closes).catch(() => null),
            WAITS_MS,
          )
        : null;
    const plans = each.map((one) => one.plan);
    const all = answered(plans, answers, results);
    const back = stood && each[0] ? await readBack(each[0].owner, plans, answers, stood) : [];
    return withReadBack(all, back);
  }

  /**
   * An order can fill in the moment before its cancel arrives. So wherever this press cancelled some, what is open there is read once more from the exchange
   * before anybody hears that it is done. A market whose answer was lost says so itself and is still asked about.
   */
  async function readBack(owner: string, plans: readonly Plan[], answers: readonly Outcome[], stood: Stood) {
    const meant = new Map<MarketId, bigint>();
    let filled = false;
    for (const [i, plan] of plans.entries()) {
      const answer = answers[i]!;
      const cancels = plan.steps.some((step) => (step.do === 'act' && step.asked) || (step.do === 'sweep' && step.without));
      if (!cancels || answer.result === 'unanswered') continue;
      if (plan.closes && !(answer.result === 'accepted' && closedAll(plan, answer))) continue;
      meant.set(plan.market, plan.closes ? ZERO : (stood.get(plan.market) ?? ZERO));
      filled ||= answer.result === 'refused' || !!answer.parts?.some((part) => part.state === 'refused');
    }
    if (meant.size === 0) return [];
    // Where the exchange said that an order was gone already, its list can run a moment behind that.
    for (let look = 0; ; look += 1) {
      const [positions, orders] = await Promise.all([venue().positions(owner), venue().openOrders(owner)]);
      const found = opened(positions.ok ? positions.data.value : null, orders.ok ? orders.data.value : null, meant);
      if (found?.length || look === 3 || (found && !filled)) return found ?? [unseen([...meant.keys()][0]!)];
      await pause();
    }
  }

  /** Several markets are one press: once the first has left, none of the others can be stopped any more. */
  function onePress({ stop, left, atOnce }: Underway): Underway {
    const quit = new AbortController();
    let gone = false;
    const stopped = () => (gone ? undefined : quit.abort());
    stop.addEventListener('abort', stopped, { once: true });
    if (stop.aborted) stopped();
    return {
      stop: quit.signal,
      left() {
        if (!gone) left();
        gone = true;
      },
      ...(atOnce ? { atOnce } : {}),
    };
  }

  /**
   * Runs one send, whose reads can take as long as a slow exchange likes, and answers at once when it ends before anything left. What still
   * runs then finds the way shut in `leaves`, the one step in front of everything that goes out.
   */
  async function inTime(underway: Underway | undefined, run: (way: Way) => Promise<Outcome>): Promise<Outcome> {
    const over = new AbortController();
    let left = false;
    const end = (why: Refusal) => (left ? undefined : over.abort(why));
    const stopped = () => end(STOPPED);
    const leaves = () => {
      over.signal.throwIfAborted();
      if (!left) underway?.left();
      left = true;
    };
    underway?.stop.addEventListener('abort', stopped);
    if (underway?.stop.aborted) stopped();
    const timer = setTimeout(() => end(TOO_SLOW), SEND_MS);
    try {
      return await unlessOver(over.signal, () => run({ over: over.signal, leaves, atOnce: underway?.atOnce }));
    } finally {
      clearTimeout(timer);
      underway?.stop.removeEventListener('abort', stopped);
    }
  }
  const unlessOver = (over: AbortSignal, run: () => Promise<Outcome>): Promise<Outcome> =>
    new Promise((resolve, reject) => {
      const ended = () => resolve(refused(over.reason as Refusal));
      if (over.aborted) return ended();
      over.addEventListener('abort', ended, { once: true });
      run().then(resolve, reject);
    });

  const accountTurn = <T>(mine: Made, run: () => Promise<T>): Promise<T> =>
    mine.plan.spends ? locks.request(`if.venue.account.${mine.owner.toLowerCase()}`, run) : run();

  type Says = (now: Outcome) => void;
  /** The first of the two: what is said while the rest still runs, or how it ended. */
  const toldSoon = (run: (says: Says) => Promise<Outcome>): Promise<Outcome> =>
    new Promise((resolve, reject) => void run(resolve).then(resolve, reject));

  /** What still runs behind an order that was told already, by its market. */
  const behind = new Map<string, Promise<void>>();
  /** Whatever comes next there is judged on what that leaves, and isn't refused for it. */
  const tidied = (market: string) => within(behind.get(market) ?? Promise.resolve(), TIDY_WAITS_MS);

  async function sendOnce(mine: Made, way: Way, says: Says, reads?: Reads, first?: First, leaves?: Leaves): Promise<Outcome> {
    const { market } = mine.plan;
    const coin = coinOf(market);
    if (!closesAll(mine.draft)) await tidied(market);
    let ends = () => {};
    const whole = new Promise<void>((resolve) => (ends = resolve));
    const tells: Says = (now) => {
      behind.set(market, whole);
      says(now);
    };
    // One market, one sender: across every tab of this browser and both fronts, from the last check until the answer. Orders
    // that use the same free money wait for each other, so that the second is judged on what the first left.
    return inMarket({ locks, owner: mine.owner, market, alone: true }, async (free): Promise<Outcome> => {
      if (!free && !closesAll(mine.draft))
        return refused({ refused: 'next.busy', words: `Something else is being sent in ${coin} right now. Nothing was sent from here.` });
      // Only whoever has the turn writes down what it checks: when the turn is free again, its page is gone.
      const checks = free ? pressBook(mine.owner, box) : null;
      const account = accountStanding(mine.owner) ?? undefined;
      checks?.put({ review: mine.id, market, does: doesOf(mine.draft), since: Date.now(), account });
      // One that is over lets go of both turns at once, also while it waits for the second or for an answer.
      return unlessOver(way.over, () =>
        accountTurn(mine, () =>
          unlessOver(way.over, () => sendInTurn(mine, way, tells, reads, first, leaves)).finally(() => plans.delete(mine.id)),
        ),
      ).finally(() => checks?.drop(mine.id));
    }).finally(() => {
      if (behind.get(market) === whole) behind.delete(market);
      ends();
    });
  }

  async function sendInTurn(mine: Made, way: Way, says: Says, reads?: Reads, first?: First, leaves?: Leaves): Promise<Outcome> {
    const { market } = mine.plan;
    const coin = coinOf(market);
    const holdsHere = holdBook(mine.owner, box);
    if (acting().owner !== mine.owner)
      return refused({ refused: 'next.other_wallet', words: 'Another wallet is connected now. Nothing was sent. Review it again.' });
    if (stands(mine.owner) !== mine.stands) return refused({ ...ANOTHER_ACCOUNT, words: `${ANOTHER_ACCOUNT.words} Nothing was sent.` });
    try {
      const held = holdsHere.of(market);
      if (held && inTheWay(held, mine.draft)) return refused(heldBack(held));
    } catch {
      return refused(UNREADABLE);
    }
    const passed: Refusal = {
      refused: 'next.turn_passed',
      words: `Something else was sent in ${coin} after this review. Nothing was sent now. Review it again.`,
    };
    if (holdsHere.turn(market) !== mine.turn) return refused(passed);
    const not = await first?.();
    if (not) return refused(not);
    // Hardly anybody needs it, so it isn't in the file everybody starts with. It comes while the account is read.
    const unread = way.atOnce ? import('./at-once').catch(() => null) : null;
    // What was read before its review says nothing new about it.
    const turnedAway = (facts: Facts, from: number | null): Outcome | null =>
      from !== null && from <= mine.readAt ? null : turnsAway(mine, rated(facts));
    const now = await readFor(mine.plan.closes, market, reads, (last) => turnedAway(last, last.at) === null, opens(mine.draft));
    if (!now.ok) return nothingSent(now.refusal);
    const seen = mine.draft.do === 'margin' ? await readMargin(now.facts) : now.facts;
    const away = turnedAway(seen, now.from);
    if (away) return away;
    const rule = await unread;
    if (way.atOnce && !rule) return refused(TOO_SLOW);
    const why = (way.atOnce && rule?.needsReview(mine.plan.steps, rated(now.facts), way.atOnce)) ?? (await noRoom(mine.plan, now.facts));
    if (why) return refused(why);
    if (mine.plan.priced) {
      // Ask about the same order. Keep the original review time for the duplicate check.
      const step = mine.plan.steps.find((s) => s.do === 'order');
      if (!step) return refused(CHANGED);
      const quote = await venue().preview(mine.owner, step.intent);
      if (!quote.ok) return refused(notSent({ kind: 'refused', code: quote.code, message: quote.message, beforeWallet: true })!);
      const next = mine.plan.priced(quote.data.value, seen);
      if ('refused' in next) return refused(next);
      if (!rarerNow()?.sameCoinTerms(mine.plan, next.preview, quote.data.value, step.intent.side))
        return refused({
          refused: 'next.coin_terms_changed',
          words: `The terms changed. Nothing was sent. ${next.words} Review it again.`,
        });
    }
    const goes = mine.plan.goesNow?.(rated(seen)) ?? { steps: mine.plan.steps, words: mine.words };
    if ('refused' in goes) return refused(goes);
    // Whoever comes next has this market's turn by now.
    if (way.over.aborted) return refused(way.over.reason as Refusal);
    try {
      // Asked again in the step that counts it: closing everything doesn't wait for a turn, so two of them could have come this far together.
      if (holdsHere.turn(market) !== mine.turn) return refused(passed);
      holdsHere.next(market);
    } catch {
      return refused(UNREADABLE);
    }
    const does = doesOf(mine.draft);
    let hold: Held = { review: mine.id, market, does, since: Date.now(), words: '', sent: [], asked: [], lost: false };
    plans.set(mine.id, hold);
    const parts: Part[] = [];
    const { steps } = goes;
    const went = () => parts.filter((part) => part.state === 'done').map((part) => sentence(part.words));
    const failed = () => parts.filter((part) => part.state !== 'done').map((part) => sentence(part.words));
    let at = 0;
    const several = steps.some((step) => step.rung);
    const elsewhere = (): Refusal | null => {
      if (acting().owner !== mine.owner) return { refused: 'next.other_wallet', words: 'Another wallet is connected now.' };
      return stands(mine.owner) === mine.stands ? null : { refused: ANOTHER_ACCOUNT.refused, words: 'You switched accounts.' };
    };
    // It takes a while until all of a ladder has gone, and closing everything doesn't wait for that. What is still to come of it never opens again what was
    // closed meanwhile: the market's count is where this press left it, or nothing more goes.
    const stops = (): Refusal | null => {
      const away = elsewhere();
      if (away || !several) return away;
      try {
        if (holdsHere.turn(market) === mine.turn + 1) return null;
        return { refused: passed.refused, words: `Something else was sent in ${coin} while these orders were going out.` };
      } catch {
        return UNREADABLE;
      }
    };
    const noted = (proof: Proof, asked: readonly Asked[] = []): void => {
      way.leaves();
      const since = Date.now();
      const step = steps[at]!;
      // A step around the order is about itself: that order went through before it, or hasn't been sent. A cancel that keeps a stop is too.
      const beside = step.do !== 'order' && steps.some((one) => one.do === 'order' || one.do === 'keep');
      // Several cancels, each with an answer of its own: what the others were told would be lost with the words of the whole press.
      const oneOf = uncancelled(steps, market).length > 0 && steps.length > 1;
      // One of a ladder is what was asked for, so it holds back every other order here. Its words say which one it is, what went before it and what didn't
      // go after it: after a reload nothing else knows that.
      const words =
        step.moves || step.rung || beside || oneOf
          ? besideWords(
              nameOf(step, market, steps),
              since,
              [...leftUndone(steps, at, market), ...(step.moves ? failed() : notBefore(failed()))],
              went(),
            )
          : `${goes.words} Sent at ${clock(since)}, no answer yet. Don't send it again: we are asking the exchange.`;
      const next: Held = {
        ...hold,
        does: beside ? 'other' : does,
        since,
        words,
        sent: [...hold.sent, proof],
        asked: [...hold.asked, ...asked],
        // Written down with it: after a reload nobody else knows that more was to come.
        after: neverSent(steps.slice(at + 1), market),
        before: beside && steps.slice(at + 1).some((one) => one.do === 'order') ? does : undefined,
      };
      // Written down first. If that fails it throws, and the signature never leaves this browser.
      holdsHere.put(next);
      pressBook(mine.owner, box).drop(mine.id);
      if (!beside && next.sent.length === 1 && (step.rung?.index ?? 1) === 1) leaves?.(proof);
      lastReviews.sent(mine);
      mine.left = words;
      hold = next;
      plans.set(mine.id, hold);
      tellHolds();
    };
    const atRate = rateIn(now.facts.market);
    const note: Note = Object.assign(noted, { over: way.over, elsewhere, stops, atOnce: way.atOnce && rule?.mostOf(way.atOnce, atRate) });
    let main: Extract<Sent, { is: 'taken' }> | null = null;
    let stopped: Refusal | null = null;
    let ordered = false;
    /** An order that was asked to go is gone, by this press or before it: only then is there something left to keep. */
    let gone = false;
    const kept: string[] = [];
    /** One of a ladder that isn't there as it was reviewed ends the press: it is told, and so is each one after it, and none of those ever leaves. */
    const endsLadder = (i: number, code: string, words: string, placed: boolean) => {
      const later = neverSent(steps.slice(i + 1), market);
      stopped = { refused: code, words: [words, ...later].join(' ') };
      parts.push({ market, words, state: 'refused', placed });
      parts.push(...later.map((one): Part => ({ market, words: one, state: 'refused', placed: false })));
    };
    let { facts } = now;
    let { judgedAt } = mine;
    /** An order of several that stays, or is gone: what was still to come for it doesn't go, and the others do. */
    let over: Moving | null = null;
    const ends = (moves: Moving, { refused: code, words }: Refusal) => {
      const told = `${capital(moves.name)}: ${words}`;
      stopped ??= { refused: code, words: told };
      parts.push({ market, words: told, state: 'refused' });
      over = moves;
    };
    /** A part of this one filled while it was on its way out, so that part has no stop or target of its own any more. */
    let filled: Moving | null = null;
    /** Something still rested behind a close, so the page has more to read than what the close did. */
    let cancelled = false;
    /** A step of this press went through, whatever becomes of the rest: the old order of a move is cancelled before the new one goes. */
    let begun = false;
    const adds = (words: string) => {
      const last = parts.pop()!;
      parts.push({ ...last, words: [sentence(last.words), words].join(' ') });
    };
    const placed = new Set<string>();
    let saysIn: ReturnType<typeof setTimeout> | undefined;
    /** How much had gone wrong when the person heard it. Null: they didn't yet. */
    let early: number | null = null;
    const endedAs = (did: Extract<Sent, { is: 'taken' }>, after: Awaited<ReturnType<typeof look>> | null): Outcome => {
      const position = after?.ok ? positionIn(after.facts) : null;
      // One order says what is left of the trade. Where a press was several, no one sum of what filled says it.
      const [one, ...others] = steps.filter((step) => step.do === 'order');
      const left =
        after?.ok && one?.do === 'order' && one.intent.kind === 'place_order' && others.length === 0 && !one.moves && did.filled !== '0'
          ? openAfter(positionIn(now.facts), { side: one.intent.side, filled: did.filled }, position)
          : undefined;
      // Its own stop says nothing about what was open before: while that can't be read, nobody says that all of it is covered.
      const alone = mine.plan.preview.effect !== 'adds' && did.protected === true;
      const isProtected = after?.ok ? position !== null && covered(position, after.facts.orders) : alone;
      return {
        result: 'accepted',
        filled: did.filled,
        price: did.price,
        orders: did.ids,
        protected: isProtected || (position === null && alone),
        ...(left === undefined ? {} : { left }),
        ...(mine.plan.goesNow ? { took: marginInDollars(steps.flatMap((step) => marginIn(step))[0]!, atRate ?? '1') } : {}),
        ...(parts.length > 1 || steps[0]?.moves || steps.some((step) => step.rung) ? { parts: [...parts] } : {}),
      };
    };
    /**
     * The whole trade is closed, and the account shows it: that is what was asked for. It holds nothing any more, the page reads what it did, and the person
     * hears it in a moment, whatever is still tidied up behind it.
     */
    let emptied: Facts | null = null;
    const flat = (facts: Facts) => {
      const did = main;
      if (saysIn !== undefined || did === null || !ordered) return;
      emptied = facts;
      try {
        holdsHere.drop(mine.id);
      } catch {
        // It stays on the list, where it is asked about again: it can hold an order back, never send one twice.
      }
      tellHolds();
      moved?.(market);
      saysIn = setTimeout(() => {
        early = failed().length;
        says(endedAs(did, { ok: true, facts }));
      }, TOLD_MS);
    };
    const sized = (step: Step): Step => {
      const [all, filled] = [step.do === 'exit' && step.ofFilled ? dec(step.size) : null, dec(main?.filled)];
      return step.do === 'exit' && all !== null && filled !== null ? { ...step, size: str(least(all, filled)) } : step;
    };
    /** What rested on a step that was turned down doesn't go. What stands by itself still does (`Step.apart`). */
    let passes = 0;
    for (const [i, step] of steps.entries()) {
      if (i < passes) continue;
      const { moves } = step;
      if (step.do === 'keep' && (moves ? moves !== filled : !gone)) continue;
      if (moves && moves === over && step.do !== 'keep') continue;
      at = i;
      const next = steps[i + 1];
      if (moves && step.do === 'act' && next?.do === 'order') {
        const seen = i === 0 ? now : await read(market);
        const why = seen.ok ? moves.still(seen.facts) : { ...seen.refusal, words: `it stays. ${seen.refusal.words}` };
        if (!seen.ok || why) {
          ends(moves, why?.refused === 'next.no_such_order' ? await endOf(moves, mine.owner) : why!);
          continue;
        }
        ({ facts } = seen);
        // Two of them that come out the same are no order sent twice, and our service knows that only of one judged after the first.
        if (placed.has(moves.terms)) {
          await pause();
          const again = await venue().preview(mine.owner, next.intent);
          if (!again.ok) {
            const no = notSent({ kind: 'refused', code: again.code, message: again.message, beforeWallet: true })!;
            ends(moves, { ...no, words: `it stays. ${no.words}` });
            continue;
          }
          judgedAt = again.data.asOf;
        }
      }
      // Our service may keep a stop itself, and then nothing is signed here.
      if (step.do === 'exit') {
        way.leaves();
        pressBook(mine.owner, box).drop(mine.id);
      }
      const before = hold.sent.length;
      // It threw before anything was noted as sent: nothing went out. After that, nobody knows.
      // Nothing that was asked for is still to come: only what it leaves behind.
      const last = steps.slice(i).every((one) => one.do === 'sweep');
      const not = several ? stops() : null;
      const sent = not
        ? turnedDown(not)
        : await sendStep(sized(step), facts, note, judgedAt, last ? flat : undefined).catch((why: unknown): Sent => {
            if (hold.sent.length > before) return { is: 'unanswered' };
            const broke = brokeUnsent(why, step.rung ? 'it' : 'anything');
            return { is: 'refused', refusal: begun || cancelled ? partWay(broke) : broke };
          });
      if (step.do === 'sweep' && !(sent.is === 'taken' && sent.parts?.length === 0)) cancelled = true;
      if (sent.is === 'unanswered') {
        // What was still to come never goes out by itself, so the person hears what isn't there.
        const left = [...(sent.beside ? [sent.beside] : []), ...leftUndone(steps, i, market)].filter((one) => !hold.words.includes(one));
        const words = sent.known && !isBeside(hold.words) ? sent.known : hold.words;
        hold = { ...hold, words: [words, ...left].join(' '), lost: true };
        try {
          holdsHere.put(hold);
        } catch {
          // It stands on the list as it was: that holds the market just as well.
        }
        tellHolds();
        moved?.(market);
        return { result: 'unanswered', words: hold.words };
      }
      if (sent.is === 'refused' && step.rung) {
        const { refused: code, words } = sent.refusal;
        const did = hold.sent.length > before ? 'placed' : 'sent';
        endsLadder(i, code, `${rungName(step.rung)} wasn't ${did}. ${sentence(words.replace(/\s*Nothing was sent\.$/, ''))}`, false);
        break;
      }
      if (sent.is === 'refused' && moves) {
        const why = sent.refusal;
        if (why.refused === 'next.filled_meanwhile') filled = moves;
        if (step.do === 'keep') adds(why.words);
        else if (step.do === 'order') ends(moves, { ...why, words: `it is cancelled, and no new one was placed. ${why.words}` });
        else ends(moves, why.refused === 'next.no_such_order' ? await endOf(moves, mine.owner) : why);
        // What is over holds nothing any more.
        hold = { ...hold, sent: [], asked: [] };
        continue;
      }
      if (sent.is === 'refused') {
        // One cancel that was asked for never waits for another. Everything else rests on what came before it.
        if (sent.refusal.refused === 'next.no_such_order' && step.do === 'act' && step.asked) gone = true;
        if (sent.refusal.refused === 'next.filled_meanwhile') gone = true;
        const apart = steps.findIndex((one, j) => j > i && one.apart);
        const goesOn =
          next?.do === 'keep' ? step.do === 'keep' || gone : step.do === 'act' && step.asked && next?.do === 'act' && next.asked;
        const words =
          goesOn && step.do !== 'order'
            ? sent.refusal.words
            : [
                sent.refusal.words,
                ...(step.without && step.do !== 'keep' ? [step.without] : []),
                ...undone(steps.slice(i + 1, apart < 0 ? undefined : apart)),
              ].join(' ');
        stopped ??= { ...sent.refusal, words };
        parts.push({ market, words, state: 'refused' });
        if (goesOn) continue;
        if (apart < 0) break;
        passes = apart;
        continue;
      }
      begun = true;
      // Answered: only what follows can still be open. An earlier step that is asked about again would only confirm itself.
      hold = { ...hold, sent: [], asked: [] };
      if (moves) {
        if (step.do === 'keep') adds((sent.parts ?? []).map((part) => part.words).join(' '));
        if (step.do !== 'order') continue;
        placed.add(moves.terms);
        ordered = true;
        const odd = (sent.parts ?? []).filter((part) => part.state !== 'done').map((part) => part.words);
        const once = (dec(sent.filled) ?? ZERO) > ZERO ? [`${shown(sent.filled)} of it filled at once.`] : [];
        const words = `${capital(moves.name)} → ${moves.to}`;
        const more = [...once, ...odd];
        parts.push({ market, words: more.length > 0 ? `${words}. ${more.join(' ')}` : words, state: odd.length > 0 ? 'refused' : 'done' });
        const was = main as Extract<Sent, { is: 'taken' }> | null;
        main = {
          is: 'taken',
          filled: str(add(dec(was?.filled) ?? ZERO, dec(sent.filled) ?? ZERO)),
          price: null,
          ids: [...(was?.ids ?? []), ...sent.ids],
        };
        continue;
      }
      if (step.rung) {
        const was: Extract<Sent, { is: 'taken' }> | null = ordered ? main : null;
        ordered = true;
        const had: Scaled = dec(was?.filled) ?? ZERO;
        const has: Scaled = dec(sent.filled) ?? ZERO;
        main = {
          is: 'taken',
          filled: str(add(had, has)),
          // No one price says what several paid.
          price: had === ZERO ? sent.price : has === ZERO ? was!.price : null,
          ids: [...(was?.ids ?? []), ...sent.ids],
          protected: (was?.protected ?? true) && sent.protected === true,
        };
        // Its stop and its target, where one of them isn't there as it was asked for.
        const around = (sent.parts ?? []).slice(step.do === 'order' && step.together ? 1 : 0);
        const odd = around.some((part) => part.state !== 'done');
        const words = [
          `${rungName(step.rung)} was placed.`,
          ...(has > ZERO ? [`${shown(sent.filled)} of it filled at once.`] : []),
          ...(odd ? around.map((part) => sentence(part.words)) : []),
        ].join(' ');
        if (odd) {
          endsLadder(i, 'next.ladder_stopped', words, true);
          break;
        }
        parts.push({ market, words, state: 'done', placed: true });
        continue;
      }
      parts.push(...(sent.parts ?? [{ market, words: step.words, state: 'done' as const }]));
      if (step.do === 'act' && step.asked) gone = true;
      if (step.do === 'keep') kept.push(...(sent.parts ?? []).map((part) => part.words));
      // A look that found nothing to do is no order that went out.
      if ((main === null && !(step.do === 'keep' && sent.ids.length === 0)) || step.do === 'order') main = sent;
      if (step.do === 'order') ordered = true;
    }
    try {
      holdsHere.drop(mine.id);
      if (ordered) holdsHere.sentAgain({ market, does, since: hold.since });
    } catch {
      // It stays on the list, where it is asked about again: it can hold an order back, never send one twice.
    }
    tellHolds();
    // What was asked for is the order. If that one was refused, what went before it is told, and never called an accepted order.
    const failedAll = main === null || (!!stopped && !ordered && steps.some((step) => step.do === 'order'));
    // A press for several markets leaves nothing to look at: every close has looked itself, and the screen reads it all again. So did one that saw
    // that nothing is open any more, and then the page has begun to read as well. Another wallet's account says nothing about this press. And whoever pressed
    // without a review hears the exchange's own answer the moment it is there.
    const looks = failedAll || reads || emptied || way.atOnce || acting().owner !== mine.owner ? null : look(market);
    if (looks)
      await within(
        looks.catch(() => null),
        LOOK_FIRST_MS,
      );
    if (!emptied || cancelled) moved?.(market);
    if (main === null && parts.length > 0 && steps[0]?.moves)
      return refused({ refused: (begun ? partWay(stopped!) : stopped!).refused, words: ['No order moved.', ...failed()].join(' ') });
    if (main === null) {
      const none = (begun && stopped ? partWay(stopped) : stopped) ?? { refused: 'next.failed', words: 'Nothing was sent.' };
      return refused({ ...none, words: [none.words, ...kept].join(' ') });
    }
    if (stopped && failedAll) {
      const { refused: code, words } = begun ? partWay(stopped) : stopped;
      return refused({ refused: code, words: [words, ...before(went()), ...failed().filter((one) => !words.includes(one))].join(' ') });
    }
    if (mine.draft.do === 'margin') own.delete(olderKey(facts));
    const after = emptied ? { ok: true as const, facts: emptied } : await looks;
    clearTimeout(saysIn);
    // The person was told already, and this went wrong behind it: it is said on its own.
    const since = early === null ? [] : failed().slice(early);
    if (since.length > 0) {
      holdsHere.settle(hold, null, { reached: true, words: since.join(' ') });
      tellHolds();
    }
    return endedAs(main, after);
  }

  /** What became of an order that was to move and is no longer open, from the exchange's own record. */
  async function endOf({ id, filled }: Moving, owner: string): Promise<Refusal> {
    const back = await venue().orderByClientId(owner, id);
    const order = back.ok ? back.data.value : null;
    const more = typeof filled === 'string' && !order?.fillUnverified && (dec(order?.filled) ?? ZERO) > (dec(filled) ?? ZERO);
    const working = order !== null && isVenueOrderWorking(order.status);
    return refusal(
      'next.no_such_order',
      order?.status === 'filled'
        ? 'it filled before it moved'
        : more
          ? working
            ? 'part of it filled before it moved, so the rest stays'
            : 'part of it filled before it moved, and the rest is gone'
          : order?.status === 'canceled'
            ? 'it was cancelled before it moved'
            : order?.status === 'expired'
              ? 'it expired before it moved'
              : order?.status === 'rejected'
                ? 'it was turned down before it moved'
                : working
                  ? 'it still waits at the exchange, so nothing new was placed for it'
                  : 'it is no longer open, so nothing was placed for it',
    );
  }

  /** `flat`: hears of an account that shows nothing open any more, before what still rests there is cancelled. */
  async function sendStep(
    step: Step,
    facts: Facts,
    note: Note,
    judgedAt: string | null = null,
    flat?: (facts: Facts) => void,
  ): Promise<Sent> {
    switch (step.do) {
      case 'order':
        return sendOrder(step, facts, note, judgedAt);
      case 'act': {
        const { key } = step;
        const proof = (): Proof => (step.gone.length > 0 ? { by: 'gone', ids: [...step.gone], key } : { by: 'answer', key });
        let signed = false;
        const onSigned = () => {
          signed = true;
          note(proof());
        };
        const result = await actions.run(step.intent, {
          actionKey: key,
          ...(step.removesStop ? { removesStop: true } : {}),
          givenUp: note.over,
          onSigned,
        });
        if (!signed && result.kind === 'refused' && result.code === 'idempotency.in_progress') note(proof());
        return eachOrder(step, result, facts.market.symbol);
      }
      case 'exit': {
        const left = await stillThere(step, facts.market.symbol);
        if ('is' in left) return left;
        const { share } = step;
        const part = share && left.size ? { size: partsOf(share.of, left.size, share.lot)[share.at]! } : {};
        return placeExit({ ...step, ...left, ...part, symbol: facts.market.symbol }, note);
      }
      case 'move': {
        const left = await stillThere(step, facts.market.symbol);
        return 'is' in left ? left : moveExit({ ...step, size: left.size ?? positionIn(facts)?.size }, note);
      }
      case 'keep':
        return keep(step, facts, note);
      case 'sweep':
        return sweep(step, facts, note, flat);
    }
  }

  /**
   * The part of a cancelled order that filled keeps its stop or target. Every answer is about what the exchange holds after the cancel,
   * so a part that filled on the way counts too. It sets one only when two looks in a row say that nobody else will.
   */
  async function keep(step: KeepStep, { owner, market: { symbol } }: Facts, note: Note): Promise<Sent> {
    const say = (state: Part['state'], words: string): Sent => ({
      is: 'taken',
      filled: '0',
      price: null,
      ids: [],
      parts: [{ market: symbol, words, state }],
    });
    let { engine } = step;
    let filled: string | null = null;
    let open: string | null = null;
    let bare = 0;
    for (let looks = 0; looks < ENGINE_LOOKS; looks += 1) {
      if (looks > 0) await pause(filled === null ? 700 : ENGINE_LOOK_MS);
      if (filled === null) {
        const back = await venue().orderByClientId(owner, step.entry);
        const order = back.ok ? back.data.value : null;
        if (order && isVenueOrderFinal(order.status)) filled = order.filled;
        else if (looks < 4) continue;
        else return say('refused', keepLine(step, { is: 'resting' }));
      }
      const now = await read(symbol);
      if (!now.ok) continue;
      engine ||= owes(now.facts, step);
      const seen = lookAt(now.facts, step, filled, engine);
      // A stop that comes too late stands, and still nobody may take it for one that works.
      if (seen.is === 'closed' || seen.is === 'covered')
        return say(seen.is === 'covered' && seen.end !== null ? 'refused' : 'done', keepLine(step, seen));
      open = seen.open;
      bare = seen.is === 'bare' ? bare + 1 : 0;
      if (seen.is !== 'bare' || bare < 2) continue;
      const side = step.entrySide === 'buy' ? 'sell' : 'buy';
      const follows = step.trail ? { trail: step.trail } : {};
      const set = await placeExit({ do: 'exit', words: '', role: step.role, side, size: seen.size, at: step.at, ...follows, symbol }, note);
      if (set.is === 'refused')
        return turnedDown({ ...set.refusal, words: keepLine(step, { is: 'refused', open, why: set.refusal.words }) });
      if (set.is === 'unanswered') return set;
      const stands = setOn(now.facts, step, open);
      return { ...set, parts: [{ market: symbol, words: keepLine(step, stands), state: stands.end === null ? 'done' : 'refused' }] };
    }
    return say('refused', keepLine(step, { is: 'unseen', open }));
  }

  /** One signed action can be several orders, and the exchange answers for each. Its "accepted" is only about the action. */
  function goneCancelWords(refusals: readonly { readonly code: string; readonly detail: string }[], count: number): string {
    const kindOfGone = (detail: string): 'filled' | 'cancelled' | 'expired' | 'unknown' => {
      if (/\balready\s+filled\b/i.test(detail)) return 'filled';
      if (/\balready\s+cancel(?:l)?ed\b/i.test(detail)) return 'cancelled';
      if (/\balready\s+expired\b/i.test(detail)) return 'expired';
      return 'unknown';
    };
    const kinds = refusals.map((one) => kindOfGone(one.detail));
    const single = kinds.length > 0 && kinds.every((k) => k === kinds[0]) ? kinds[0]! : 'unknown';
    const gone = refusals.length;
    if (count === 1) {
      if (single === 'filled') return FILLED;
      if (single === 'cancelled') return 'That order was already cancelled.';
      if (single === 'expired') return 'That order had already expired.';
      return 'That order was gone already: filled or cancelled.';
    }
    if (single === 'filled') return `${gone} of ${count} orders already filled.`;
    if (single === 'cancelled') return `${gone} of ${count} orders were already cancelled.`;
    if (single === 'expired') return `${gone} of ${count} orders had already expired.`;
    return `${gone} of ${count} orders were gone already: filled or cancelled.`;
  }

  function eachOrder(step: Extract<Step, { do: 'act' }>, result: ActionResult, market: string): Sent {
    const sent = taken(result);
    const legs = result.kind === 'outcome' && result.outcome.accepted ? (result.outcome.legs ?? []) : [];
    if (sent.is !== 'taken') return sent;
    if (step.intent.kind !== 'cancel_orders') return sent;
    const odd = legs.flatMap((leg) => (leg.accepted ? [] : [leg.refusal]));
    const stays = odd.filter((one) => !GONE.has(one.code));
    const goneRefusals = odd.filter((one) => GONE.has(one.code));
    const gone = goneRefusals.length;
    if (stays.length === 0 && (gone === 0 || !(step.asked || step.mustCancel))) return sent;
    const count = step.gone.length;
    const why = stays[0]
      ? refusal(
          stays[0].code,
          `The exchange didn't cancel ${count === 1 ? 'that order' : `${stays.length} of ${count} orders`}, so ${stays.length === 1 ? 'it still rests' : 'they still rest'}: ${stays[0].detail}.`,
        )
      : refusal('next.no_such_order', goneCancelWords(goneRefusals, count));
    // What has to go first didn't go, or there is nothing left that did.
    if (!step.asked || odd.length === count) return turnedDown(why);
    const done = `${count - odd.length} of ${count} orders ${count - odd.length === 1 ? 'is' : 'are'} cancelled.`;
    return {
      ...sent,
      parts: [
        { market, words: done, state: 'done' },
        { market, words: why.words, state: 'refused' },
      ],
    };
  }

  /**
   * How much is still open once a part has closed, for a step that waits for that. One that finds nothing open has nothing to do. The
   * exchange's list can run a moment behind its answer.
   */
  async function stillThere({ after }: { readonly after?: string }, market: string): Promise<{ readonly size?: string } | Sent> {
    if (after === undefined) return {};
    for (let look = 0; look < 4; look += 1) {
      if (look > 0) await pause();
      const now = await read(market);
      if (!now.ok) continue;
      const position = positionIn(now.facts);
      if (!position) return { is: 'taken', filled: '0', price: null, ids: [], parts: [] };
      if (compare(dec(position.size) ?? ZERO, dec(after) ?? ZERO) < 0) return { size: position.size };
    }
    return turnedDown(refusal('next.not_closed_yet', "We can't see yet that this part has closed."));
  }

  /** What has to be true before an order goes. Null: it is, or the order asks for nothing. */
  async function notFree(
    { replaces, onceFlat, onceSet }: Extract<Step, { do: 'order' }>,
    { market: { symbol }, owner }: Facts,
  ): Promise<Refusal | null> {
    const coin = coinOf(symbol);
    if (onceSet) {
      for (let look = 0; ; look += 1) {
        // The exchange itself, never what a screen read: that it took the change doesn't say that the market stands so.
        const back = await venue().leverage(owner, symbol, undefined, undefined, true);
        if (back.ok && back.data.value && sameSetting(back.data.value, onceSet)) break;
        if (look === BEFORE_IT_LEAVES - 1)
          return refusal(
            'next.leverage_unsure',
            `We can't see yet that ${coin} is set to ${onceSet.leverageBps / 10_000}×, ${onceSet.marginMode} margin. Your order has not been sent.`,
          );
        await pauseBefore(look + 1);
      }
    }
    if (replaces) {
      for (let look = 0; look < BEFORE_IT_LEAVES; look += 1) {
        if (look > 0) await pauseBefore(look);
        const back = await venue().orderByClientId(owner, replaces.id);
        const order = back.ok ? back.data.value : null;
        if (!order) continue;
        if (typeof replaces.filled === 'string') {
          if (order.fillUnverified) continue;
          const more = sub(dec(order.filled) ?? ZERO, dec(replaces.filled) ?? ZERO);
          if (more > ZERO)
            return refusal('next.filled_meanwhile', `${shown(str(more))} ${coin} of the old order filled before it was gone.`);
        } else {
          // A cancelled order has zero open now. Its amount less the reported reduction preserves what was left at cancellation.
          if (sub(dec(order.amount)!, dec(order.filled)!) !== dec(replaces.filled.remaining)) continue;
        }
        if (isVenueOrderFinal(order.status) && order.status !== 'filled') return null;
      }
      return refusal('next.old_order_unsure', "We can't see yet that the old order is gone, and two could trade twice.");
    }
    if (!onceFlat) return null;
    let open: string | null = null;
    for (let look = 0; look < BEFORE_IT_LEAVES; look += 1) {
      if (look > 0) await pauseBefore(look);
      const now = await read(symbol);
      if (!now.ok) continue;
      open = positionIn(now.facts)?.size ?? null;
      if (open === null) return null;
    }
    return open === null
      ? refusal('next.account_unread', "The account can't be read right now, so we can't see that the old position is closed.")
      : refusal('next.still_open', `${shown(open)} ${coin} of the old position is still open.`);
  }

  /** Cancels what a close leaves behind. A stop goes only when the exchange shows that nothing is open any more. */
  async function sweep(
    { orders, whole: all }: Extract<Step, { do: 'sweep' }>,
    { market: { symbol } }: Facts,
    note: Note,
    flat?: (facts: Facts) => void,
  ): Promise<Sent> {
    const nothing: Sent = { is: 'taken', filled: '0', price: null, ids: [], parts: [] };
    for (let looks = 0; looks < 4; looks += 1) {
      if (looks > 0) await pause();
      const now = await look(symbol);
      if (!now.ok) continue;
      const open = positionIn(now.facts) !== null;
      const entries = orders === 'cancel' ? now.facts.orders.filter((o) => o.symbol === symbol && !o.reduceOnly) : [];
      // An order that can still open a trade has to be gone before anybody hears that everything is closed.
      if (!open && entries.length === 0) flat?.(now.facts);
      if (open && all && looks < 3) continue;
      const gone = namesOf([...entries, ...(open ? [] : leftovers(now.facts))]);
      if (gone.length === 0) return nothing;
      let last: Sent = nothing;
      for (const ids of batches(gone, now.facts)) {
        last = await sendStep({ ...cancelStep(now.facts, ids, '', !open) }, now.facts, note);
        if (last.is !== 'taken') return last;
      }
      const words = `${gone.length} ${gone.length === 1 ? 'order' : 'orders'} that still rested ${gone.length === 1 ? 'is' : 'are'} cancelled.`;
      return { ...last, parts: [{ market: symbol, words, state: 'done' }] };
    }
    return turnedDown(refusal('next.not_swept', "The account can't be read right now, so what still rests there wasn't cancelled."));
  }

  function taken(result: ActionResult): Sent {
    // The same action is already running in another request: what that one hears isn't known here.
    if (result.kind === 'refused' && result.code === 'idempotency.in_progress') return { is: 'unanswered' };
    const refusal = notSent(result);
    if (refusal) return { is: 'refused', refusal };
    if (result.kind !== 'outcome' || !result.outcome.accepted) return { is: 'unanswered' };
    const order = result.outcome.order;
    return {
      is: 'taken',
      filled: order?.filled ?? '0',
      price: order?.averagePrice ?? null,
      ids: result.clientOrderId ? [result.clientOrderId] : [],
    };
  }

  async function sendOrder(step: Extract<Step, { do: 'order' }>, facts: Facts, note: Note, judgedAt: string | null): Promise<Sent> {
    const { intent, together: withExits, words } = step;
    const { owner } = facts;
    const why = await notFree(step, facts);
    if (why) return turnedDown(why);
    if (step.spread) {
      const { sendSpread } = await import('./spread-send');
      return sendSpread(step.spread, step, facts, note, api);
    }
    const sentAt = Date.now();
    const proof = (): Proof => ({
      by: 'order',
      id: withExits?.entryId ?? venueClientOrderId(facts.status.venue.id, intent.clientOrderKey),
      key: withExits?.intent.actionKey ?? intent.clientOrderKey,
    });
    // Written down with it: an answer that never comes can't say either that the exchange took the order and turned its stop down.
    const legs = (withExits?.exits ?? []).map(({ kind, trigger, amount, id }): Asked => ({
      kind: kind === 'stop_loss' ? 'stop' : 'target',
      trigger,
      covers: amount,
      id,
    }));
    let stopped = note.stops();
    const halted = (): Sent | null => {
      if (!stopped || step.rung || step.moves) return stopped && turnedDown(stopped);
      return turnedDown({ ...stopped, words: `${stopped.words} ${UNSENT} Review it again.` });
    };
    let signed = false;
    const run = () =>
      actions.run(withExits?.intent ?? intent, {
        ...(judgedAt ? { reviewedAt: judgedAt } : {}),
        // Our service holds it to the same rule, and to its own largest order where that is lower.
        ...(note.atOnce ? { instant: true, instantMaxQuote: note.atOnce } : {}),
        givenUp: note.over,
        onSigned: () => {
          // Making it ready takes as long as the exchange likes, so much can have changed since it was asked. What isn't written down never leaves (`planMemory`).
          stopped = note.stops();
          if (stopped) return;
          signed = true;
          note(proof(), legs);
        },
      });
    const early = halted();
    if (early) return early;
    let result = await run();
    // Making it ready had no answer, and nothing was signed. Whoever pressed isn't sent back for that: the same order is made ready once more, under
    // the same key, for as long as a press may take. Where a step before it has left already, nothing else ends this.
    while (
      Date.now() - sentAt < SEND_MS &&
      !signed &&
      !halted() &&
      !note.over.aborted &&
      result.kind === 'refused' &&
      result.beforeWallet &&
      result.code === PREPARE_UNREAD
    ) {
      await pause();
      // Whoever is connected now would sign the next try, and that needn't be who pressed.
      stopped = note.stops();
      if (!stopped && step.rung) stopped = (await notFree(step, facts)) ?? note.stops();
      if (!stopped) result = await run();
    }
    const not = halted();
    if (not) return not;
    const answer = withExits ? entryAnswer(result) : result;
    if (!signed && answer.kind === 'refused' && answer.code === 'idempotency.in_progress') note(proof(), legs);
    if (answer.kind === 'outcome' && answer.outcome.accepted && answer.outcome.order?.fillUnverified) {
      if (!signed) note(proof(), legs);
      return { is: 'unanswered' };
    }
    const entry = taken(answer);
    if (entry.is === 'refused' && intent.timeInForce === 'ALO' && WOULD_TRADE.test(entry.refusal.words))
      return turnedDown(
        refusal(
          'next.post_would_trade',
          `The price moved, so at ${shown(intent.price)} it would have traded at once. It is post only, so the exchange turned it down.`,
        ),
      );
    if (entry.is !== 'taken') return entry;
    const market = facts.market.symbol;
    const part = (text: string, state: Part['state']): Part => ({ market, words: text, state });
    if (!withExits) {
      if (intent.trigger && !intent.reduceOnly && answer.kind === 'outcome' && answer.outcome.accepted && answer.outcome.order) {
        const guard = stopNoun(intent.side === 'buy' ? 'long' : 'short');
        const sets = (intent.exitsOnFill ?? []).map(({ role, price }) =>
          part(`INTAFACED places the ${role === 'stop_loss' ? guard : 'take profit'} at ${shown(price)} once it fills.`, 'done'),
        );
        return { ...entry, parts: [part(words, 'done'), ...sets] };
      }
      if (intent.timeInForce !== 'IOC' || answer.kind !== 'outcome' || !answer.outcome.accepted) return entry;
      if (didNothing(answer.outcome.order)) return turnedDown(NOT_FILLED);
      const less = compare(dec(entry.filled) ?? ZERO, dec(intent.amount) ?? ZERO) < 0;
      const some = `Only ${shown(entry.filled)} of ${shown(intent.amount)} ${coinOf(market)} went: the price moved too far for the rest.`;
      return less && answer.outcome.order ? { ...entry, parts: [part(some, 'done')] } : entry;
    }
    const guard = stopNoun(intent.side === 'buy' ? 'long' : 'short');
    const named = (kind: ExitLeg[0]) => (kind === 'stop_loss' ? guard : 'take profit');
    const exits = await readExitsNow({ sent: withExits, answer: result, sentAt }, (id) => venue().orderByClientId(owner, id));
    if (exits.is === 'nothing') return turnedDown(NOT_FILLED);
    if (exits.is === 'unread') {
      if (exits.what === 'order' || exits.waits) return { is: 'unanswered' };
      const names = withExits.exits.map((one) => `${named(one.kind)} at ${shown(one.trigger)}`).join(' and the ');
      return {
        is: 'unanswered',
        known: filledWords(market, { side: intent.side, filled: exits.filled, price: entry.price, exits: names }),
      };
    }
    const waits = exits.is === 'waiting' || (exits.is === 'missing' && exits.waits);
    const stands = ({ id }: { readonly id: string }) => exits.is !== 'missing' || !exits.gone.includes(id);
    const lines = withExits.exits.map((one) => {
      const name = `${named(one.kind)} at ${shown(one.trigger)}`;
      if (!stands(one)) return part(`The exchange turned down the ${name}.`, 'refused');
      return part(waits ? `The ${name} starts with the first part that fills.` : `The ${name} stands.`, 'done');
    });
    const ids = [withExits.entryId, ...withExits.exits.filter(stands).map((one) => one.id)];
    const answered = { ...entry, filled: exits.filled, ids };
    const stop = withExits.exits.find((one) => one.kind === 'stop_loss');
    if (!stop || stands(stop)) return { ...answered, protected: stop !== undefined && !waits, parts: [part(words, 'done'), ...lines] };
    // Taking it back, or setting its stop after all, is for the wallet that placed it.
    const away = note.elsewhere();
    if (away)
      return {
        ...answered,
        protected: false,
        parts: [part(words, 'done'), ...lines, part(`${away.words} It stays without a ${guard}.`, 'refused')],
      };
    if (waits) {
      // It rests without the stop that was asked for, and could fill at any moment: it is taken back.
      const key = keys.cancelBatch(owner, draftId(Date.now(), exitsMade++));
      const orders = [{ symbol: market, venueClientOrderId: withExits.entryId }];
      const back = {
        do: 'act',
        words: '',
        intent: { kind: 'cancel_orders', orders },
        key,
        gone: [withExits.entryId],
        removesStop: false,
      } as const;
      const gone = await sendStep(back, facts, note);
      if (gone.is === 'unanswered') return gone;
      if (gone.is === 'taken' && (dec(exits.filled) ?? ZERO) === ZERO)
        return {
          is: 'refused',
          refusal: {
            refused: 'next.stop_turned_down',
            words: `The exchange turned down the ${guard}, so the order was taken back. Nothing was bought or sold.`,
          },
        };
      lines.push(gone.is === 'taken' ? part('The rest of the order was taken back.', 'done') : part(gone.refusal.words, 'refused'));
    }
    // The exchange took the order and turned its stop down. The person asked for that stop, so it is set at once on its own.
    const again = await positionNow(market);
    const bare = again ? dec(stillOpen(again.position, again.orders)) : null;
    // No more than this order bought: what had no stop before was left without one by its owner.
    const size = bare === null ? null : str(least(bare, dec(exits.filled) ?? bare));
    if (size === null) return { ...answered, protected: again !== null, parts: [part(words, 'done'), ...lines] };
    const side = intent.side === 'buy' ? 'sell' : 'buy';
    const others = again !== null && exitsOn(again.position, again.orders, 'stop_loss').length > 0;
    const follows = withExits.intent.orders.find((one) => one.trigger?.role === 'stop_loss')?.trigger?.trail;
    const trail = follows ? { trail: { by: follows.by, away: follows.retracement } } : {};
    const set = await placeExit({ do: 'exit', words: '', role: 'stop_loss', side, size, at: stop.trigger, ...trail, symbol: market }, note);
    if (set.is === 'unanswered') return set;
    const second =
      set.is === 'taken'
        ? part(`The ${guard} at ${shown(stop.trigger)} was set on its own.`, 'done')
        : part(
            `${others ? `The ${shown(size)} ${coinOf(market)} this order added` : 'Your position'} has no ${guard}: ${set.refusal.words}`,
            'refused',
          );
    return { ...answered, protected: set.is === 'taken', parts: [part(words, 'done'), ...lines, second] };
  }

  const positionNow = async (market: string) => {
    const now = await read(market);
    const position = now.ok ? positionIn(now.facts) : null;
    return now.ok && position ? { position, orders: now.facts.orders } : null;
  };

  let exitsMade = 0;
  async function placeExit(step: Extract<Step, { do: 'exit' }> & { symbol: string }, note: Note): Promise<Sent> {
    const { owner, connect, session } = acting();
    if (!owner) return { is: 'refused', refusal: { refused: 'next.no_wallet', words: 'Connect your trading wallet first.' } };
    const choice = chooseSigner('place_order', owner, session());
    if ('needs' in choice)
      return { is: 'refused', refusal: notSent({ kind: 'refused', code: SESSION_NEEDED, message: '', beforeWallet: true })! };
    const created = await whenConnected({ connect, owner }, () =>
      venue().createProtection({
        owner,
        symbol: step.symbol,
        side: step.side,
        quantity: canonical(step.size),
        triggerSource: 'mark',
        ...(step.trail
          ? { kind: 'trailing_stop', [step.trail.by === 'percent' ? 'trailingPercent' : 'trailingDistance']: canonical(step.trail.away) }
          : { kind: step.role, triggerPrice: step.at }),
        ...(step.replaces ? { replaces: step.replaces } : {}),
        clientOrderId: protectionClientId(Date.now(), exitsMade++),
        signer: choice.signer,
      }),
    );
    if ('kind' in created)
      return { is: 'refused', refusal: { refused: 'next.wallet_failed', words: created.detail ?? 'The wallet was not connected.' } };
    if (!created.ok) {
      const refusal = notSent({ kind: 'refused', code: created.code, message: created.message, beforeWallet: true })!;
      return { is: 'refused', refusal };
    }
    if (created.data.restsOn !== 'venue') return { is: 'taken', filled: '0', price: null, ids: [] };
    const { actionKey, prepared } = created.data;
    // Where the exchange gives such a stop no name of ours, only our service can say what became of it.
    const id = step.trail && deps.status()?.trailsStopsAlone ? null : prepared.venueClientOrderId;
    const asked: Asked = { kind: step.role === 'stop_loss' ? 'stop' : 'target', trigger: step.at, covers: step.size, id: id ?? actionKey };
    const onSigned = () => note(id ? { by: 'order', id, key: actionKey } : { by: 'answer', key: actionKey }, [asked]);
    return taken(await actions.sendPrepared(created.data, { intent: null, onSigned }));
  }

  /** `size`: what is open now. Where a stop can't be moved in its place, the new one is for no more than that. */
  async function moveExit({ order, at, size }: Extract<Step, { do: 'move' }> & { size?: string }, note: Note): Promise<Sent> {
    const { owner, connect, session } = acting();
    const id = order.venueClientOrderId;
    if (!owner || !id) return { is: 'refused', refusal: { refused: 'next.no_wallet', words: 'Connect your trading wallet first.' } };
    const choice = chooseSigner('place_order', owner, session());
    if ('needs' in choice)
      return { is: 'refused', refusal: notSent({ kind: 'refused', code: SESSION_NEEDED, message: '', beforeWallet: true })! };
    let last: Sent = { is: 'taken', filled: '0', price: null, ids: [id] };
    /** Taking off the old one left, and no answer has said whether it is gone. What a later try hears is about that try alone. */
    let leaving: Sent | null = null;
    const end = await runExitMove<Sent>(3, async (placed) => {
      const asked = await whenConnected({ connect, owner }, () =>
        venue().moveTrigger({ owner, symbol: order.symbol, venueClientOrderId: id, triggerPrice: at, signer: choice.signer }),
      );
      if ('kind' in asked)
        return {
          kind: 'refused',
          again: false,
          refusal: { is: 'refused', refusal: { refused: 'next.wallet_failed', words: asked.detail ?? 'The wallet was not connected.' } },
        };
      if (!asked.ok) {
        if (placed && asked.code === 'trade.trigger_not_resting') return { kind: 'done' };
        const refusal = notSent({ kind: 'refused', code: asked.code, message: asked.message, beforeWallet: true })!;
        return { kind: 'refused', again: true, refusal: { is: 'refused', refusal } };
      }
      const { does, prepared, actionKey, next } = asked.data;
      const proof = (): Proof =>
        does === 'cancel'
          ? { by: 'gone', ids: [id], key: actionKey }
          : does === 'place' && prepared.venueClientOrderId
            ? { by: 'order', id: prepared.venueClientOrderId, key: actionKey }
            : { by: 'trigger', id, price: at, key: actionKey };
      const kind = /stop/.test(order.trigger?.role ?? '') ? 'stop' : 'target';
      const covers = does === 'place' && size && compare(dec(size)!, dec(order.remaining)!) < 0 ? size : order.remaining;
      const guard: Asked[] = does === 'cancel' ? [] : [{ kind, trigger: at, covers, id }];
      const sent = taken(await actions.sendPrepared(asked.data, { intent: null, onSigned: () => note(proof(), guard) }));
      // The same name goes out again, so no second one can come of it. In its place it is one order, whatever the answer was.
      if (sent.is === 'unanswered' && does !== 'move') {
        const unsure: Sent = { ...sent, beside: BOTH_MAY_REST };
        if (does === 'cancel') leaving = unsure;
        return { kind: 'refused', again: true, stands: does === 'cancel' ? 'yes' : 'unknown', refusal: unsure };
      }
      if (sent.is !== 'taken') return { kind: 'refused', again: sent.is === 'refused', refusal: sent };
      last = sent;
      return next === 'done' ? { kind: 'done' } : { kind: 'more', placed: does === 'place' };
    });
    if (end.kind === 'done') return last;
    if (leaving) return leaving;
    if (end.kind === 'refused' && (!end.placed || end.refusal.is !== 'refused')) return end.refusal;
    const why = end.kind === 'refused' && end.refusal.is === 'refused' ? ` ${end.refusal.refusal.words}` : '';
    return turnedDown(refusal(MOVE_UNFINISHED, `The new one stands, and the old one is still there too.${why}`));
  }

  /** The order that a new stop or target was to take the place of, where it still rests beside it. */
  async function stillBeside(held: Held, came: readonly Asked[]): Promise<VenueOrder | null | 'unread'> {
    const own = held.sent.flatMap((proof) => (proof.by === 'order' ? [proof.id] : []));
    const places = held.asked.flatMap((one) => (own.length > 0 && !own.includes(one.id) && !came.includes(one) ? [one.id] : []));
    if (places.length === 0) return null;
    const now = await read(held.market);
    if (!now.ok) return 'unread';
    return now.facts.orders.find((one) => one.trigger && places.includes(one.venueClientOrderId ?? '')) ?? null;
  }

  /**
   * What isn't there of the stop and the target that were signed together with an order that did reach the exchange. It can take an order and turn its stop
   * down, and nobody heard that of an answer that never came. Null: that can't be said yet. `entry`: that order as it stands, where the exchange shows it.
   */
  async function lacks(owner: string, held: Held, came: readonly Asked[]): Promise<{ entry: VenueOrder | null; lines: string[] } | null> {
    const own = held.sent.flatMap((proof) => (proof.by === 'order' ? [proof] : []));
    const by = async (id: string): Promise<VenueOrder | null | 'unread'> => {
      const back = await venue().orderByClientId(owner, id);
      return back.ok ? back.data.value : 'unread';
    };
    // A list can be behind, so what it doesn't show counts as missing only after a while. What can't be read by then is said to be just that.
    const settled = Date.now() - held.since >= LEG_SETTLES_MS;
    const shows = await by(own.find(({ key }) => came.some(({ id }) => legIds(key).includes(id)))!.id);
    // The exchange took that order. While its list doesn't show even that one, the list is behind and says nothing about the stop.
    if (shows === null) return null;
    const entry = shows === 'unread' ? null : shows;
    if (didNothing(entry)) return { entry, lines: [] };
    const lines: string[] = [];
    for (const { kind, trigger } of came) {
      // One that was set on its own after the first was turned down guards it just as well.
      const those = held.asked.filter(
        (one) => one.kind === kind && one.trigger === trigger && (came.includes(one) || own.some(({ id }) => id === one.id)),
      );
      const found = await Promise.all(those.map((one) => by(one.id)));
      if (found.some((one) => one !== null && one !== 'unread' && exitStands(one))) continue;
      if (!settled && found.some((one) => one === null || one === 'unread')) return null;
      const name = `Its ${kind === 'stop' ? 'stop loss' : 'take profit'} at ${shown(trigger)}`;
      if (found.includes('unread')) {
        lines.push(`${name} can't be read right now. Check the protection of your ${coinOf(held.market)} yourself.`);
        continue;
      }
      // It did stand, and went when the trade did: there is nothing left for it to guard.
      if (entry && !stillWaits(entry) && found.some((one) => one !== null && one !== 'unread' && one.status === 'canceled')) {
        const now = await read(held.market);
        if (now.ok && !positionIn(now.facts)) continue;
      }
      lines.push(`${name} did not stand there.${kind === 'stop' ? ` Check the protection of your ${coinOf(held.market)}.` : ''}`);
    }
    return { entry, lines };
  }
  const legIds = (key: string): string[] => {
    const on = status()?.venue.id;
    return on ? EXIT_LEG_NAMES.map((name) => venueClientOrderId(on, `${key}:${name}`)) : [];
  };
  /** What was signed together with an order goes by that order's own name. Everything else that was asked for has one of its own. */
  const cameWith = ({ sent, asked }: Held): Asked[] => {
    const ids = sent.flatMap((proof) => (proof.by === 'order' ? legIds(proof.key) : []));
    return asked.filter(({ id }) => ids.includes(id));
  };

  /**
   * Asks about one hold. It ends when everything that may have gone out is answered for, never because time passed. Only the account that sent it can
   * answer: where another one came to stand there meanwhile, it is asked again once its own is back.
   */
  async function ask(owner: string, held: Held): Promise<void> {
    const stood = stands(owner);
    const spread = held.sent.find((proof) => proof.by === 'answer' && proof.key.startsWith('spread-'));
    if (spread) {
      const { settleSpread } = await import('./spread-send');
      if (await settleSpread(owner, stood, held, spread.key, api, box)) {
        tellHolds();
        moved?.(held.market);
      }
      return;
    }
    const found = await findOutAll({ venue: venue(), api: api(), owner }, held);
    if (found.is === 'waiting') return;
    const mine = holdBook(owner, box);
    if (stands(owner) !== stood || !mine.list().some((one) => one.review === held.review)) return;
    // Which exchange it is says what its stop is called there: until that is known, nobody can say what became of that one.
    if (found.is === 'reached' && held.asked.length > 0 && !status()) return;
    const came = cameWith(held);
    const stays = found.is === 'reached' ? await stillBeside(held, came) : null;
    if (stays === 'unread') return;
    const bare = found.is === 'reached' && came.length > 0 ? await lacks(owner, held, came) : { entry: null, lines: [] };
    if (!bare || stands(owner) !== stood || !mine.list().some((one) => one.review === held.review)) return;
    const end = found.is === 'reached' ? { ...found, order: found.order ?? bare.entry } : found;
    const reached = (end.is === 'reached' && !didNothing(end.order)) || someArrived(held);
    // Nobody pressed for this answer, so whoever wants the same again hears it first, in either front.
    mine.settle(held, null, {
      reached,
      ...became(held, end, stays, bare.lines),
      // At an exchange we left it may be there: that stays said, whatever is sent here.
      again: end.is === 'elsewhere' ? undefined : (held.before ?? (reached || held.does === 'other' ? undefined : held.does)),
      whole: bare.lines.length === 0 && nothingLeft(held, end, stays),
    });
    if (end.is === 'reached' && end.order && !didNothing(end.order)) mine.sentAgain(held);
    tellHolds();
    moved?.(held.market);
    void read(held.market);
  }

  /** A press whose page went away while it was still being checked. Whoever gets the market's turn knows that nobody sends it any more. */
  async function tellUnsent(): Promise<void> {
    const { owner } = acting();
    if (!owner) return;
    const checks = pressBook(owner, box);
    await Promise.all(
      checks.list().map(({ review, market }) =>
        inMarket({ locks, owner, market, alone: true }, async (free) => {
          const one = free ? checks.at(review) : null;
          if (!one) return;
          const mine = holdBook(owner, box);
          // One that did leave is on the other list, and is asked about there.
          if (!mine.list().some((held) => held.review === review))
            mine.settle({ ...one, words: '', sent: [], asked: [], lost: false }, null, {
              reached: false,
              words: unsentWords(one),
              again: one.does,
            });
          checks.drop(review);
          tellHolds();
        }),
      ),
    );
  }

  /** Every market with something unanswered, each asked about once at a time in all tabs. */
  async function askAll(): Promise<void> {
    const { owner } = acting();
    if (!owner) return;
    const mine = holdBook(owner, box);
    const list = mine.list().filter((one) => mine.isHere(one));
    const markets = new Set(list.map((one) => one.market));
    await Promise.all(
      [...markets].map((market) =>
        inMarket({ locks, owner, market, alone: true }, async (free) => {
          if (free) for (const held of list) if (held.market === market) await ask(owner, held);
        }),
      ),
    );
  }

  function guards(market: string): Known<readonly Guard[]> {
    const facts = known.get(market);
    if (!facts || facts.partial) return { is: 'loading' };
    const position = positionIn(facts);
    let asked: readonly Asked[];
    try {
      const held = book()?.of(market);
      const came = held ? cameWith(held) : [];
      asked = held?.asked.filter((one) => !came.includes(one)) ?? [];
    } catch {
      return { is: 'unknown', why: UNREADABLE.words };
    }
    if (facts.owed === null) return { is: 'unknown', why: "The stops our engine still sets can't be read right now." };
    const value = position ? guardsOf(position, facts.orders, facts.owed, asked) : [];
    return { is: speaks(began.get(market) ?? 0) ? 'known' : 'old', value, at: facts.at };
  }

  /** The market in front of the person plus the two stalest markets looked at recently. */
  const watchedMarkets = () => {
    const seen = [...looked].filter(([, at]) => Date.now() - at < LOOKED_AT_MS).map(([market]) => market);
    const front = seen.includes(fronts) ? fronts : seen[0];
    const rest = seen.filter((one) => one !== front).sort((a, b) => (known.get(a)?.at ?? 0) - (known.get(b)?.at ?? 0));
    return [...(front ? [front] : []), ...rest.slice(0, 2)];
  };

  /** Keeps asking about whatever has no answer, and keeps the figures of the markets somebody is looking at fresh. */
  function start(): () => void {
    const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
    let asking = false;
    const pollUnsent = () => {
      if (asking || hidden()) return;
      asking = true;
      // What can't be read is shown as that, and asked again.
      void Promise.all([tellUnsent(), askAll()])
        .catch(tellHolds)
        .finally(() => (asking = false));
    };
    const again = setInterval(pollUnsent, ASK_AGAIN_MS);
    let look: ReturnType<typeof setTimeout> | undefined;
    const scheduleLook = () => {
      clearTimeout(look);
      look = hidden() ? undefined : setTimeout(lookAround, untilBeat(LOOK_MS));
    };
    const lookAround = () => {
      if (hidden()) {
        look = undefined;
        return;
      }
      scheduleLook();
      for (const market of watchedMarkets()) void read(market, 'again');
    };
    const onVis = () => {
      if (hidden()) {
        clearTimeout(look);
        look = undefined;
        return;
      }
      pollUnsent();
      lookAround();
    };
    const doc = typeof document !== 'undefined' && typeof document.addEventListener === 'function' ? document : null;
    doc?.addEventListener('visibilitychange', onVis);
    scheduleLook();
    const other = (event: StorageEvent) => (book()?.keeps(event.key) ? tellHolds() : undefined);
    window.addEventListener('storage', other);
    // What can't be read now is looked at again in a moment.
    const tellAll = () => {
      tellHolds();
      void tellUnsent().catch(() => {});
    };
    tellAll();
    // Every screen asks again, and each of them has its market read at that moment.
    const askAgain = () => {
      silent.clear();
      doubts.clear();
      looks.set({ is: 'known', value: Date.now(), at: Date.now() });
    };
    const stops = [watchActing?.(tellAll), watchAccountTurns(tellAll), onLookAgain?.(askAgain)];
    return () => {
      for (const stop of stops) stop?.();
      clearInterval(again);
      clearTimeout(look);
      doc?.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('storage', other);
    };
  }

  return {
    /** What was last read about a market, for a page that has no reads of its own. */
    seen: (market: string): Facts | null => known.get(market) ?? null,
    /** How the next trade in a market would stand. Asking reads it: "ETH isolated" names one that no page may have looked at. */
    leverage: (market: string): Facts['leverage'] | null => glanceAt(market)?.leverage ?? null,
    /** How far an order at the market may go at the most, in hundredths of a percent, as it was read last. */
    slipCap: (): string | null => newest()?.capBps ?? null,
    /** What this draft would use there, from what was read last: its own leverage and margin where it says them. */
    terms(market: string, draft: Draft): Facts['leverage'] | null {
      const facts = known.get(market);
      if (!facts) return null;
      const goes = withUsual(draft, facts);
      return goes.do === 'open' || goes.do === 'ladder' ? leverageFor(goes, facts).leverage : facts.leverage;
    },
    /** The market in front of the person: its figures are the freshest. */
    front: (market: string) => void (fronts = market),
    preview,
    reckoned,
    asRead,
    previewAt,
    /** Its first figures are on their way, so a preview has none yet. Without a wallet, or after a read that failed, this is false. */
    reads: (market: string): boolean => lastOf(market) === null && (underway.get(market) ?? 0) > 0,
    marginFor,
    /** Whoever asks always gets an answer. A review sends nothing, so when it breaks nothing went out. */
    review: (asked: Draft): Promise<Reviewed | Refused> =>
      review(asked).catch(() => ({ refused: 'next.failed', words: 'That went wrong. Nothing was sent.' })),
    send,
    holds: holds as Live<readonly Hold[]>,
    told: asTheyStand(toldLive, lists),
    /** The same list for whoever only looks in passing: watching it is no sign that somebody read it. */
    became: asTheyStand(told as Live<readonly Told[]>, lists),
    /** Somebody else in this page wrote into the memory of what was sent. */
    lookAgain: tellHolds,
    /** One of the person's own rules changed: drop cached rule answers and refresh the markets on screen. */
    rulesChanged() {
      for (const key of shared.keys()) if (key.includes('dailyLoss.get') || key.includes('coolDown.get')) shared.delete(key);
      for (const market of watchedMarkets()) void read(market, 'again');
    },
    looks: looks as Live<number>,
    /** Every stop and target on one market's position, with what it is worth now. Unknown is never "no stop". */
    guards,
    start,
  };
}
export type Orders = ReturnType<typeof createOrders>;

const NOTHING: Short = { equity: null, free: null, marginUsed: null };
const EMPTY: Preview = {
  problems: [{ field: 'market', words: 'Reading the market.', weight: 'stops', reading: true }],
  size: null,
  value: null,
  margin: null,
  price: null,
  slippage: null,
  worst: null,
  fee: null,
  liquidation: { before: null, after: null },
  ifStop: null,
  ifTarget: null,
  before: NOTHING,
  after: NOTHING,
};
