/** Standalone account answers. No command, browser, account cache or clock lives here. */
import type { Answer } from '../../night/answer.ts';
import type { Danger, Dec, MarketId, Order, Position } from '../../plug.ts';
import type { Elsewhere, Move, Sums } from '../../plug/money.ts';
import type { Line, StopSoldNow, WorstDayMove } from '../../plug/lines.ts';
import type { SafeMoneyStatus } from '../../plug/safe-money.ts';
import type { Walk } from '../../plug/waits.ts';
import type { Question } from './question-words.ts';
import type { Also } from '../../plug/also.ts';
import { bareIdea, kindOf, sortsOf } from '../also.ts';
import { heldWords, holdersOf, holdsNone, ideasMost } from '../also-said.ts';
import { countOf, yoursOf } from '../also-count.ts';
import { atStake } from '../at-stake.ts';
import { allAtStops, atStops, type AtStops } from '../at-stops.ts';
import { atRate, rateIn, tradeAt } from '../aside.ts';
import { bareTradesLine, bareTradesOf } from '../bare-trades.ts';
import { money } from '../format.ts';
import { dueIn } from '../afford.ts';
import { elsewhereSays } from '../elsewhere.ts';
import { coverOf, saidAs, shareCovered, unsureSays, type Cover } from '../cover.ts';
import { abs, cmp, isDec, mul, round, sign } from '../dec.ts';
import { maxRealLossForPosition, unprotectedLine, type UnprotectedLineResult } from '../worst-day.ts';
import { amount, billsShortWords, cents, grouped, safeShortWords, valid } from '../safe-short.ts';
import { askNoStopButton, askNoStopReason, stopDe, stopsDe, stopNoun } from '../stop-words.ts';
import { shrinkButton, tightenButton } from './shared-words.ts';

export { questionOf, type Question, type Intent } from './question-words.ts';

/** Everything they have, in the figures that stand on Home. */
export interface WholeMoney {
  total: Dec;
  /** It is the last one, of this time, because a place doesn't answer. Null: it is of now. */
  had: { at: string } | { on: string } | null;
  /** Only with `had`: a place was missing in it already, so it is no sum of all they had. */
  part?: true;
  /** What nobody could read, a sentence each. `total` is then without it, or of before. */
  unread: readonly string[];
  /** The list "What you own". A null value has no price now, and `total` is without it. */
  lines: readonly {
    of: { dollars: 'trading' | 'wallet' | 'spending' | 'savings' | 'protected' | 'ideas' | 'orders' | 'on its way' } | { coin: string };
    value: Dec | null;
  }[];
  /** What is borrowed of the dollars in `lines`: they are what lies there, and `total` is less this. Left out: nothing is. */
  borrowed?: Dec;
  /** A copied account stands in trading, and the total is that account alone. */
  copied: boolean;
  /** What of the total lies in a wallet of theirs that isn't open. Left out: nothing does. */
  beside?: readonly Elsewhere[];
}

export interface QuestionFacts {
  now: number;
  /** The app supplies its winning sentence and the walk verdict. Public readers can supply the night's judge directly. */
  line?: (Pick<Line, 'words' | 'market' | 'button' | 'unread' | 'until' | 'moment'> & Partial<Pick<Line, 'press'>>) | null;
  /** Current exchange reads confirmed there is no exposure or unresolved instruction. */
  clearBook?: boolean;
  /** True only when `holdings` (and `owned`, if present) were freshly read and hold no volatile coins. */
  allCash?: boolean;
  walk?: Walk | null;
  night?: Answer | null;
  dangers?: readonly Danger[] | null;
  positions?: readonly Position[] | null;
  orders?: readonly Order[] | null;
  /** How many orders are still worked off in pieces, a paused one too. They stand in a list of their own. Null: one of those can't be read. */
  running?: number | null;
  /** The coins they own of what they trade. Null: that can't be read. Not there: this reader knows the trades alone. */
  owns?: readonly string[] | null;
  moves?: readonly Move[] | null;
  equity?: Dec | null;
  /** Null: nobody can say it now. Not there: this reader knows the trading account alone, and says so. */
  whole?: WholeMoney | null;
  /** What a stop did in the last twelve hours. Null: it can't be read, or no fresh price is there. */
  sold?: StopSoldNow | null;
  withdrawable?: Dec | null;
  /** Activity for the requested period, only when every source answered. Negative means paid. */
  sums?: Pick<Sums, 'fees' | 'funding' | 'earned' | 'blind' | 'missingFees' | 'pending'> | null;
  /** What keeps those sums from being whole although every list answered: a network fee, or the engine's own sentence about a gap. */
  lacks?: string | null;
  /** The list those sums need and that couldn't be read, by its sentence, while nothing else is on its way. */
  pastUnread?: string | null;
  /** Coverage is decided by Money. The amount in trading cannot certify a bill. */
  cover?: {
    short: Dec;
    through: string | null;
    /** The one that is due first. */
    next?: { readonly name: string; readonly amount: Dec; readonly days: number };
  } | null;
  /** What Money itself says of the safe money. Home's line can be about something else, or was put off: neither makes this whole. */
  safe?: Pick<SafeMoneyStatus, 'shortfall' | 'inTransitToSafe' | 'moveOffer' | 'explicitTarget' | 'target'> | null;
  /** What can still leave for safe money although a forced close comes nearer. Worked out only when the answer is about that. */
  spare?: () => SafeMoneyStatus['moveOffer'];
  /** What trades or pays beside the account. Not there: this reader knows the account alone. */
  also?: Also | null;
  /** Optional coin worst-day history for standalone unprotected-trade answers (same helper as Home, desk, and Raycast). */
  worstDay?: Readonly<Record<MarketId, WorstDayMove>> | null;
  /** What the money is worth that a cross trade in each market shares (`behindEach` in `../aside.ts`). Null, or not there: not known, and no loss is said. */
  backingEquity?: Readonly<Record<MarketId, Dec | null>> | null;
  /** What one of the coin that each trade counts in is worth in dollars (`ratesEach` there). Not there: only what counts in USDC is known. */
  rates?: Readonly<Record<MarketId, Dec | null>> | null;
  /** Each list of markets has money of its own (`Account.together`), so what the trades of one can lose ends there. */
  apart?: boolean;
}

export interface Reply {
  is: 'yes' | 'no' | 'cant tell' | 'answer';
  words: string;
  why: string;
  todo: string | null;
  market: MarketId | null;
  /** It is about safe money that is short, so Money's own offer goes with it. */
  safe?: true;
  /** No single stop is offered with this, because the trade is too large for one order or its market takes too little of it. The button shows the trade. */
  large?: true;
}
const reply = (words: string, is: Reply['is'] = 'answer', why = '', todo: string | null = null, market: MarketId | null = null): Reply => ({
  is,
  words,
  why,
  todo,
  market,
});
/** What each open trade does at its stops. Without the list of dangers nobody has said that a stop can fill. */
export const stopsOf = ({ positions, dangers, rates }: Pick<QuestionFacts, 'positions' | 'dangers' | 'rates'>): (AtStops | null)[] =>
  (positions ?? []).map((p) => atStops(p, dangers ? { is: 'known', value: dangers, at: 0 } : undefined, rateIn(rates, p)));
const coin = (id: string) =>
  id
    .split(':')
    .pop()!
    .replace(/-PERP$/, '');
const cost = (x: Dec, de: boolean): string => {
  const magnitude = abs(x);
  const cents = money(magnitude);
  if (sign(magnitude) && cents === '0.00') return de ? 'weniger als 0,01 USD' : 'less than $0.01';
  return de ? cents.replace(/[,.]/g, (c) => (c === '.' ? ',' : '.')) + ' USD' : '$' + cents;
};
const first = (text: string) => text.split(/[.!?](?:\s|$)/)[0]!.trim();
const trimEnd = (text: string) => text.trim().replace(/[.!]+$/, '');
const sideOf = (market: MarketId | null, f: QuestionFacts): Position['side'] | undefined => {
  if (!market || !f.positions) return undefined;
  const targetCoin = coin(market);
  return (f.positions.find((p) => sameMarket(p.market, market)) ?? f.positions.find((p) => coin(p.market) === targetCoin))?.side;
};

/** Shared unprotected-position sentence (same function as Home, desk, and Raycast) when `facts.line` was not passed in. */
const unprotectedReason = (market: MarketId | null, f: QuestionFacts): string | null => {
  const said = unprotected(market, f);
  return said && trimEnd(said.words);
};
const unsureDe = ({ why }: Extract<Cover, { is: 'unsure' }>, name: string): string =>
  `Auf den ${stopDe} für ${name} ist kein Verlass: ${why === 'server' ? 'Er wartet auf unserem Server und nicht an der Börse' : why === 'limit' ? 'Eine schnelle Bewegung kann ihn überspringen' : 'Er kommt vielleicht erst nach der Zwangsschließung'}`;
/** Why a trade isn't covered, where no cost is said. One whose stop stands, on our server for example, is never said to have none. */
const notCovered = (market: MarketId, f: QuestionFacts, de: boolean): string => {
  const pos = f.positions?.find((p) => sameMarket(p.market, market));
  const cover = pos && coverOf(pos);
  const name = coin(market);
  if (cover?.is !== 'unsure') return askNoStopReason(name, sideOf(market, f), de);
  const guard = stopNoun(pos?.side);
  return de ? unsureDe(cover, name) : `You can’t count on the ${guard} of your ${name} trade: ${unsureSays(cover, guard)}`;
};
/** What that trade can cost, in the figure and in the words of the sentence. */
export function unprotected(market: MarketId | null, f: QuestionFacts): UnprotectedLineResult | null {
  if (!market || !f.positions) return null;
  const targetCoin = coin(market);
  const pos =
    f.positions.find((p) => p.market === market || p.market.replace(/-PERP$/, '') === market.replace(/-PERP$/, '')) ??
    f.positions.find((p) => coin(p.market) === targetCoin);
  if (!pos || pos.guardsRead === 'unknown' || pos.guardsRead === 'old') return null;
  const cover = coverOf(pos);
  if (cover.is !== 'none' && cover.is !== 'late' && cover.is !== 'part' && cover.is !== 'unsure') return null;
  const danger = f.dangers?.find(
    (d) =>
      !d.draft &&
      d.market !== null &&
      (d.market === pos.market || coin(d.market) === targetCoin) &&
      (d.kind === 'no stop' || d.kind === 'late stop'),
  );
  const liqCap =
    danger && danger.when?.startsWith('at worst') && danger.cost !== null && isDec(danger.cost) && sign(danger.cost) > 0
      ? danger.cost
      : null;
  const bareSize = cover.is === 'part' ? cover.bare : pos.size;
  const rate = rateIn(f.rates, pos);
  const own = tradeAt(pos, rate);
  const maxLoss =
    own && maxRealLossForPosition(own, bareSize, f.backingEquity?.[pos.market] ?? null, liqCap && atRate(liqCap, rate, 'ceil'));
  return unprotectedLine({
    coin: targetCoin,
    side: pos.side,
    bareSize,
    mark: own?.mark ?? pos.mark,
    kind: saidAs(cover),
    ...(cover.is === 'part' ? { coveredShare: shareCovered(cover, pos.size) } : {}),
    maxLoss,
    worstDay: f.worstDay?.[pos.market] ?? f.worstDay?.[market] ?? null,
  });
}

/** The night's check calls a market "BTC", the rest of the app "BTC-PERP". */
const sameMarket = (a: MarketId | null, b: MarketId | null) =>
  a !== null && b !== null && a.replace(/-PERP$/, '') === b.replace(/-PERP$/, '');

/** The trades without a stop that are held against each other for the first place. Their worst days have to be read. */
export const bareTrades = (named: MarketId | null, dangers: QuestionFacts['dangers']) =>
  // Without a stop to offer there, the walk's own stays.
  (dangers ?? []).filter(
    (d) =>
      !d.draft &&
      d.kind === 'no stop' &&
      d.market !== null &&
      (sameMarket(d.market, named) || (d.fix?.do === 'protect' && d.fix.market === d.market)),
  );

/** Of several trades without a stop, the one that would cost most. The exchange lists them in no order that means anything. `named`: the walk's own. */
function dearest(named: MarketId | null, f: QuestionFacts): MarketId | null {
  const bare = bareTrades(named, f.dangers);
  const own = bare.find((d) => sameMarket(d.market, named));
  if (!own) return named;
  // Each market's worst day arrives by itself. Until all are here every trade is held against the same 10%, or the answer would change its mind.
  const worst = bare.map((d) => unprotected(d.market, f));
  const said = worst.every((x) => x?.source === 'worst-day') ? worst : bare.map((d) => unprotected(d.market, { ...f, worstDay: null }));
  let most = bare.indexOf(own);
  said.forEach((x, i) => {
    const [cost, before] = [x?.cost ?? null, said[most]?.cost ?? null];
    if (cost !== null && before !== null && cmp(cost, before) > 0) most = i;
  });
  return bare[most]!.market;
}

/** An amount exactly as Home writes it. */
const onHome = (x: Dec, de: boolean): string => {
  const [text, minus] = [money(abs(x)), money(x).startsWith('−') ? '−' : ''];
  return minus + (de ? text.replace(/[,.]/g, (c) => (c === '.' ? ',' : '.')) + ' USD' : '$' + text);
};
/** More coins than this are counted: the sentence has to be read at a glance. */
const COINS = 3;
const DOLLARS = {
  trading: ['in dollars in trading', 'als Dollar im Handel'],
  wallet: ['in dollars in your wallet', 'als Dollar in deiner Wallet'],
  spending: ['in dollars to spend', 'als Dollar zum Ausgeben'],
  savings: ['in savings', 'im Ersparten'],
  protected: ['in dollars in protected money', 'als Dollar im geschützten Geld'],
  ideas: ['with your ideas and copies', 'bei deinen Ideen und Kopien'],
  orders: ['in dollars for orders from your wallet', 'als Dollar für Orders aus deiner Wallet'],
  'on its way': ['in dollars on its way', 'als Dollar unterwegs'],
} as const;
/** Where it lies, in one sentence. Empty: there is nothing to tell apart. */
function whereItLies({ lines, borrowed }: Pick<WholeMoney, 'lines' | 'borrowed'>, de: boolean): string {
  const some = lines.flatMap(({ of, value }) => (value === null || money(value) === money('0') ? [] : [{ of, value }]));
  const coins = some.flatMap(({ of, value }) => ('coin' in of ? [{ name: of.coin, value }] : [])).sort((a, b) => cmp(b.value, a.value));
  const named = coins.slice(0, coins.length > COINS + 1 ? COINS : coins.length);
  const rest = coins.length - named.length;
  const parts = [
    ...some.flatMap(({ of, value }) => ('dollars' in of ? [`${onHome(value, de)} ${DOLLARS[of.dollars][de ? 1 : 0]}`] : [])),
    ...named.map((c) => `${onHome(c.value, de)} in ${c.name}`),
    // Without an amount: this sum stands nowhere on Home.
    ...(rest ? [de ? `der Rest in ${rest} weiteren Coins` : `the rest in ${rest} other coins`] : []),
  ];
  const loan = borrowed ? onHome(borrowed, de) : null;
  if (!parts.length) return loan === null ? '' : de ? `${loan} sind geliehen` : `${loan} is borrowed`;
  const listed = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} ${de ? 'und' : 'and'} ${parts.at(-1)!}` : parts[0]!;
  // Taken off at the end, so that the parts add up to the total.
  const less = loan === null ? '' : de ? `, abzüglich ${loan} geliehen` : `, less ${loan} borrowed`;
  return (de ? `Das sind ${listed}` : `That is ${listed}`) + less;
}
/** "How much do I have": Home's own total and where it lies. A part never stands as the whole. */
function everything(w: WholeMoney | null, trading: Dec | null | undefined, de: boolean): Reply | null {
  if (!w || !valid(w.total)) {
    if (!valid(trading)) return null;
    const v = onHome(trading, de);
    return reply(de ? `Du hast ${v} im Handel. Der Rest ist gerade nicht bekannt` : `You have ${v} in trading. The rest isn’t known now`);
  }
  const v = onHome(w.total, de);
  const dark = w.lines.flatMap(({ of, value }) => (value === null && 'coin' in of ? [of.coin] : []));
  const missing = [
    w.unread.length === 0
      ? ''
      : de
        ? 'Ein Teil konnte nicht gelesen werden'
        : w.unread.length > 1
          ? `${w.unread.length} places couldn’t be read`
          : trimEnd(w.unread[0]!),
    dark.length === 0
      ? ''
      : dark.length > 1
        ? de
          ? `${dark.length} Coins haben gerade keinen Preis und sind nicht mitgezählt`
          : `${dark.length} coins have no price now and aren’t counted`
        : de
          ? `${dark[0]!} hat gerade keinen Preis und ist nicht mitgezählt`
          : `${dark[0]!} has no price now and isn’t counted`,
    ...(w.beside ?? []).map((one) => elsewhereSays(one, (amount) => onHome(amount, de), de)),
  ];
  // What is listed is of now, and never the parts of a total of before.
  const why = [w.had ? '' : whereItLies(w, de), ...missing].filter(Boolean).join('. ');
  if (w.had) {
    const [en, german] = 'at' in w.had ? [`at ${w.had.at}`, `um ${w.had.at}`] : [`on ${w.had.on}`, `am ${w.had.on}`];
    if (w.part) return reply(de ? `Was ${german} gelesen werden konnte: ${v}` : `What could be read ${en}: ${v}`, 'answer', why);
    return reply(de ? `Was du ${german} hattest: ${v}` : `What you had ${en}: ${v}`, 'answer', why);
  }
  if (w.unread.length) return reply(de ? `Was gelesen werden konnte: ${v}` : `What could be read: ${v}`, 'answer', why);
  if (w.copied) return reply(de ? `Deine Kopie ist ${v} wert` : `Your copy is worth ${v}`, 'answer', why);
  return reply(de ? `Du hast ${v}` : `You have ${v}`, 'answer', why);
}

/** Safe money that Money calls short, and how much of it Money offers to move. */
function shortSafe(f: QuestionFacts, no: string, de: boolean): Reply | null {
  const said = safeShortWords(f.safe, de);
  if (said === null) return null;
  const [free, spare] = [f.safe?.moveOffer ?? null, f.spare?.() ?? null];
  const offer = free ?? spare;
  const move = offer && valid(offer.amount) ? cents(offer.amount, de, 'floor') : null;
  // Home never offers this one, because a forced close comes nearer. Whoever asks gets it, with what it does.
  const cost = de
    ? `${move} herauszunehmen lässt weniger Geld hinter deinen Trades, aber jeder Stopp hält noch`
    : `Moving ${move} out leaves less money behind your trades, but every stop still holds`;
  const todo = de ? (move ? `${move} verschieben` : 'Sicheres Geld zeigen') : move ? `Move ${move}` : 'Show safe money';
  return { ...reply(no, 'no', move && !free ? `${said}. ${cost}` : said, todo), safe: true };
}

/**
 * Several trades without a stop are all named, in the sentence of "Can I walk away?" itself: one alone would read as if the others were fine. The
 * stop that goes with the answer is for the first of them. In German each answer still names one, and so does Raycast (`night`), which compares the
 * trades one by one while their past comes in and says how far it is.
 */
function namingAll(r: Reply, f: QuestionFacts, de: boolean): Reply {
  if (de || f.night || r.is !== 'no' || r.market === null || !f.positions) return r;
  const bare = bareTradesOf(f.positions, f);
  const about = f.positions.find((p) => sameMarket(p.market, r.market));
  if (bare.length < 2 || !about || about.guardsRead !== 'known' || coverOf(about).is !== 'none') return r;
  const large = /It is too large for one order.*$/.exec(r.why)?.[0];
  const all = trimEnd(bareTradesLine(bare)!.words);
  const name = coin(about.market);
  if (large) return { ...r, why: `${all}. ${large.replace(/^It/, name)}` };
  // Beside several names the button says whose stop it sets.
  return { ...r, why: all, todo: r.todo === askNoStopButton(about.side, false) ? `${r.todo} for ${name}` : r.todo };
}

/** An all-clear about the trades of the account, with what an idea beside them can still lose. One that is bare or unread takes it back. */
function besideThem(r: Reply, f: QuestionFacts, q: Question, unknown: Reply): Reply {
  if (r.is !== 'yes' || !f.also) return r;
  const say = (en: string, german: string) => (q.de ? german : en);
  const bare = bareIdea(f.also);
  if (bare)
    return reply(
      q.direct ? say('No', 'Nein') : say('Needs attention', 'Handlungsbedarf'),
      'no',
      say(
        `your ${kindOf(bare.run)} holds ${bare.coin}, and nothing protects it`,
        `${bare.run.what === 'copy' ? 'dein kopierter Trader' : 'deine Idee'} hält ${bare.coin}, und nichts schützt das`,
      ),
    );
  if (f.also.coming) return unknown;
  const most = ideasMost(f.also);
  if (f.also.unread.length || most === null)
    return reply(
      unknown.words,
      'cant tell',
      q.de
        ? 'was ohne dich weiterläuft, lässt sich gerade nicht lesen'
        : `${f.also.unread[0] ?? `What ${yoursOf(f.also.ideas.filter((one) => one.most === null).map(({ run }) => run))} can lose`} can’t be read right now`,
    );
  const runs = f.also.ideas.map(({ run }) => run),
    still = holdersOf(f.also).map(({ run }) => run);
  if (!sign(most) && !still.length) return r;
  const german = countOf(runs, (n, kind) =>
    kind === 'idea' ? (n === 1 ? 'deine Idee' : `deine ${n} Ideen`) : n === 1 ? 'dein kopierter Trader' : `deine ${n} kopierten Trader`,
  ).replace(' and ', ' und ');
  const own = sign(most)
    ? say(
        `${yoursOf(runs)} can lose about ${cost(most, false)} more today`,
        `${german} ${runs.length === 1 ? 'kann' : 'können'} heute noch etwa ${cost(most, true)} verlieren`,
      )
    : say(
        `${still.length === 1 ? `one of your ${sortsOf(still)} has a trade` : `${still.length} of your ${sortsOf(still)} have trades`} open`,
        `${still.length === 1 ? 'eines davon, was von selbst handelt, hat' : `${still.length} davon, was von selbst handelt, haben`} noch etwas offen`,
      );
  return { ...r, why: r.why ? `${own}. ${r.why[0]!.toUpperCase()}${r.why.slice(1)}` : own };
}
/** No trade of the account is open. What an idea holds is said beside it, and where that isn't known nobody says "none". */
function noneOpen(f: QuestionFacts, q: Question, unknown: Reply): Reply {
  const say = (en: string, german: string) => (q.de ? german : en);
  const none = reply(say('You have no open trades', 'Du hast keine offenen Trades'));
  if (!f.also || holdsNone(f.also)) return none;
  if (f.also.coming) return unknown;
  const said = besideThem({ ...none, is: 'yes' }, f, q, unknown);
  if (said.is !== 'yes') return said;
  return reply(
    say('You have no open trades of your own', 'Du hast keine eigenen offenen Trades'),
    'answer',
    say(heldWords(f.also).join(' '), 'was für dich von selbst handelt, hat etwas offen'),
  );
}
const safety = (q: Question, f: QuestionFacts, unknown: Reply): Reply =>
  besideThem(namingAll(safetyOf(q, f, unknown), f, q.de), f, q, unknown);
function safetyOf({ de, direct }: Question, f: QuestionFacts, unknown: Reply): Reply {
  const no = direct ? (de ? 'Nein' : 'No') : de ? 'Handlungsbedarf' : 'Needs attention';
  const { line, walk, night } = f;
  // The invitation to choose a safe amount says nothing about the current risk. A known shortfall does.
  const setup = line?.moment === 'start' && line.press && 'open' in line.press && line.press.open === 'safe-money';
  // Nor does the offer of a day limit: today's loss is over, and what stands open is what can still hurt. A limit that was reached does speak.
  const offer = line?.moment === 'day' && line.press && 'open' in line.press && line.press.open === 'day-limit';
  const short = shortSafe(f, no, de);
  // What is known to be missing beats a line that could not be read or has run out. In German it is said from Money's figures: Home's is English.
  const passed = short !== null && line && (line.unread || (line.until !== null && line.until <= f.now) || (de && line.moment === 'start'));
  if (line && line.moment !== 'win' && !setup && !offer && !passed) {
    if (line.until !== null && line.until <= f.now) return unknown;
    const uncertain = line.unread;
    // The start line's second question is already answered by its button. Keep the loss estimate for a trade.
    const reason = line.moment === 'start' ? first(line.words) : trimEnd(line.words);
    if (de && line.market && /has no (?:stop|auto-)|would close your/i.test(reason)) {
      const side = sideOf(line.market, f);
      return reply(
        uncertain ? unknown.words : no,
        uncertain ? 'cant tell' : 'no',
        notCovered(line.market, f, true),
        askNoStopButton(side, true),
        line.market,
      );
    }
    return reply(uncertain ? unknown.words : no, uncertain ? 'cant tell' : 'no', reason, line.button, line.market ?? null);
  }
  // Silence (including dismissal) is never evidence of safety.
  if (walk?.is === 'not yet') {
    const fix = walk.fix;
    const named = fix && 'market' in fix ? (fix.market ?? null) : null;
    if (fix?.do === 'close' && named) {
      return reply(no, 'no', trimEnd(walk.line), shrinkButton(coin(named), fix.share, de), named);
    }
    if (fix?.do === 'protect' && named && walk.fixLoss && isDec(walk.fixLoss) && sign(walk.fixLoss) > 0) {
      const covered = walk.fixLossCount ?? Math.max(walk.tighten?.length ?? 1, f.positions?.length ?? 1);
      const steps = walk.tighten?.length ?? 1;
      return reply(no, 'no', first(walk.line), tightenButton(coin(named), walk.fixLoss, covered, steps, de), named);
    }
    if (!fix && walk.split) {
      const { market, parts, each } = walk.split;
      const side = sideOf(market, f);
      const name = coin(market);
      // Without its question: there is no single one to want.
      const bare = first((!de && unprotectedReason(market, f)) || notCovered(market, f, de));
      const many = de
        ? `Der Trade ist zu groß für einen Auftrag und braucht ${parts} ${stopsDe} über je ${grouped(each, '.', ',')} ${name}`
        : `It is too large for one order, so it needs ${parts} ${stopNoun(side)}es of ${grouped(each, ',', '.')} ${name} each`;
      return { ...reply(no, 'no', `${bare}. ${many}`, de ? `${name} zeigen` : `Show ${name}`, market), large: true };
    }
    // No stop can be named for it now, for example because its market takes too little at once. What it can cost is known all the same.
    const nameless = !fix && (walk.bare?.[0] ?? /^(\S+) has no (?:stop|auto-(?:sell|close))/i.exec(walk.line)?.[1]);
    const bare = nameless ? f.positions?.find((p) => p.market === nameless || coin(p.market) === nameless)?.market : undefined;
    if (bare) {
      const words = first((!de && unprotectedReason(bare, f)) || notCovered(bare, f, de));
      return { ...reply(no, 'no', words, de ? `${coin(bare)} zeigen` : `Show ${coin(bare)}`, bare), large: true };
    }
    const market = fix?.do === 'protect' ? dearest(named, f) : named;
    const side = sideOf(market, f);
    const action =
      fix?.do === 'protect'
        ? askNoStopButton(side, de)
        : fix?.do === 'cancel'
          ? de
            ? 'Aufträge prüfen'
            : 'Check pending orders'
          : de
            ? 'Positionen prüfen'
            : 'Check open trades';
    const shared = !de && fix?.do === 'protect' ? unprotectedReason(market, f) : null;
    const other =
      market !== null &&
      (de
        ? market !== named || /ha(?:s|ve) no (?:stop|auto-(?:sell|close))/i.test(walk.line)
        : /ha(?:s|ve) no (?:stop|auto-(?:sell|close))/i.test(walk.line))
        ? notCovered(market, f, de)
        : null;
    // Where the most it can cost is known, that stays beside the reason.
    const worst = /At worst you lose the \$\S+ set aside for it/.exec(walk.line)?.[0];
    return reply(no, 'no', shared ?? other ?? `${first(walk.line)}${worst ? `. ${worst}` : ''}`, action, market);
  }
  if (night?.is === 'not yet' && night.why[0]) {
    const named = night.why[0];
    const most = named.what === 'no stop' ? dearest(named.market, f) : null;
    const why = night.why.find((one) => one.what === 'no stop' && sameMarket(one.market, most)) ?? named;
    const shared =
      !de && (why.what === 'no stop' || why.what === 'late stop' || why.what === 'small stop') ? unprotectedReason(why.market, f) : null;
    return reply(no, 'no', shared ?? first(why.words), why.todo, why.market);
  }
  const urgent = f.dangers?.find((d) => ['near liquidation', 'no stop', 'late stop', 'stop fired'].includes(d.kind));
  if (urgent) {
    // The walk is often a moment later than the dangers. Both name the same trade, or the answer would change under an Enter.
    const market = urgent.kind === 'no stop' ? dearest(urgent.market, f) : urgent.market;
    const side = sideOf(market, f);
    const pos = market ? f.positions?.find((p) => p.market === market) : undefined;
    const confirmedBare = Boolean(pos && coverOf(pos).is === 'none');
    const shared = !de && (urgent.kind === 'no stop' || urgent.kind === 'late stop') ? unprotectedReason(market, f) : null;
    const reason =
      market && urgent.kind === 'no stop' && confirmedBare ? (shared ?? notCovered(market, f, de)) : (shared ?? first(urgent.words));
    const todo =
      market && urgent.kind === 'no stop' && confirmedBare ? askNoStopButton(side, de) : de ? 'Position prüfen' : 'Check this trade';
    return reply(no, 'no', reason, todo, market);
  }
  // After every danger to an open trade, and before anything that sounds like an all-clear.
  if (short) return short;
  if (walk?.is === 'cant tell' || night?.doubts.length)
    return reply(unknown.words, 'cant tell', first(walk?.line ?? night?.doubts[0]?.words ?? ''));
  /** An idea holds a trade too, and that one isn't theirs to forget. */
  const own = !f.also || holdsNone(f.also) ? '' : de ? 'eigenen ' : 'of your own ';
  if (f.positions?.length === 0 && f.orders?.length === 0 && f.clearBook) {
    if (f.allCash && !own && !f.also?.ideas.length)
      return de
        ? reply('Ja, gerade ist nichts investiert, also verringern fallende Preise dein Geld nicht', 'yes')
        : reply('Yes', 'yes', 'Nothing is invested now, so price drops can’t lower your dollars');
    return de
      ? reply(`Ja, du hast gerade keine ${own}offenen Trades oder Aufträge`, 'yes')
      : reply('Yes', 'yes', `You have no open trades or orders ${own}right now`);
  }
  if (walk?.is === 'go' || night?.is === 'go' || night?.is === 'empty') {
    const empty = night?.is === 'empty' || (f.positions?.length === 0 && f.orders?.length === 0 && !f.running);
    // Whoever reads only the first words must not hear that all is well: a stop limits a loss, and bills aren't in here.
    if (empty)
      return reply(
        de ? `Du hast keine ${own}offenen Trades oder Aufträge` : `You have no open trades or orders${own && ' of your own'}`,
        'yes',
      );
    // Only where the night's judge counts a stop for all of every trade: one that goes with a smaller target is none.
    const covered = night ? night.covered === night.rows.length : walk?.covered === true;
    const stake = covered && f.positions ? atStake(allAtStops(stopsOf(f)), f.positions.length, de, f.owns) : null;
    return stake === null
      ? reply(
          de ? 'Prüfung bestanden' : 'Check passed',
          'yes',
          de
            ? 'der Check auf Zwangsschließungen ist bestanden, Verluste sind trotzdem möglich'
            : 'the liquidation check passed, though losses are still possible',
        )
      : reply(stake, 'yes', de ? 'ein plötzlicher Sprung kann mehr kosten' : 'a sudden jump can cost more');
  }
  return unknown;
}

const periods = {
  today: ['today', 'heute'],
  yesterday: ['yesterday', 'gestern'],
  week: ['over the last seven calendar days', 'in den letzten sieben Kalendertagen'],
  'this week': ['this week', 'diese Woche'],
  'last week': ['last week', 'letzte Woche'],
};
/** It never says that the stop saved anything: what would have happened without it nobody knows. */
function soldReply({ sold, now }: QuestionFacts, de: boolean): Reply {
  const say = (en: string, german: string) => (de ? german : en);
  if (!sold) return reply(say('I can’t say that right now', 'Das kann ich gerade nicht sagen'), 'cant tell');
  const activity = say('Open Activity', 'Aktivität öffnen');
  if (sold.is === 'none' || sold.until <= now)
    return reply(
      say('No stop loss sold in the last 12 hours', 'In den letzten 12 Stunden hat kein Stop-Loss verkauft'),
      'answer',
      '',
      activity,
    );
  if (sold.is !== 'sold')
    return reply(
      sold.side === 'long'
        ? say(
            'A stop loss sold part of a trade in the last 12 hours. That isn’t compared with the price now',
            'In den letzten 12 Stunden hat ein Stop-Loss einen Teil eines Trades verkauft. Das wird nicht mit dem Kurs jetzt verglichen',
          )
        : say(
            'A stop loss bought back part of a short trade in the last 12 hours. That isn’t compared with the price now',
            'In den letzten 12 Stunden hat ein Stop-Loss einen Teil eines Short-Trades zurückgekauft. Das wird nicht mit dem Kurs jetzt verglichen',
          ),
      'answer',
      '',
      activity,
    );
  if (!de) return reply(sold.words);
  const german = (text: string) => text.replace(/[,.]/g, (c) => (c === '.' ? ',' : '.'));
  const size = sold.size.replace(/^\S+/, german);
  const [did, way] = sold.side === 'short' ? ['zurückgekauft', 'höher'] : ['verkauft', 'niedriger'];
  const then =
    sold.than === 'further' && sold.by !== null
      ? `Der Kurs ist jetzt ${german(sold.now)} USD: ${size} ${sold.side === 'short' ? `kosten ${cost(sold.by, true)} mehr` : `sind ${cost(sold.by, true)} weniger wert`}`
      : sold.than === 'not further'
        ? `Der Kurs ist jetzt nicht ${way}`
        : `Der Kurs ist jetzt ${way}, für diese Menge um weniger als einen Cent`;
  // The size stands once: here, or in the sentence after it.
  const what = sold.than === 'further' ? '' : `${size} `;
  return reply(`Dein ${stopDe} hat ${what}${sold.average ? 'im Schnitt ' : ''}bei ${german(sold.price)} USD ${did}. ${then}`);
}

export function answerQuestion(q: Question, f: QuestionFacts): Reply {
  const { de, intent } = q;
  const say = (en: string, german: string) => (de ? german : en);
  const unknown = reply(
    say('I can’t tell from the current account data', 'Das kann ich mit den aktuellen Kontodaten nicht sagen'),
    'cant tell',
  );
  const none = (): Reply => noneOpen(f, q, unknown);
  const ps = f.positions;
  switch (intent) {
    case 'unknown':
      return q.currency
        ? reply(say('I can only read these amounts in dollars', 'Diese Beträge kann ich nur in US-Dollar anzeigen'), 'cant tell')
        : q.advice
          ? reply('Nobody can tell you that', 'cant tell', 'We give no advice on what to buy or sell')
          : reply(say('I don’t understand that question', 'Diese Frage verstehe ich nicht'), 'cant tell');
    case 'safety':
    case 'sleep':
      return safety(q, f, unknown);
    case 'trouble': {
      if (!ps) return unknown;
      if (!ps.length) return none();
      const a = safety(q, f, unknown);
      if (a.market && a.is === 'no' && ps.some((p) => p.market === a.market)) return { ...a, is: 'answer', words: a.why, why: '' };
      if (!f.dangers || (a.is === 'cant tell' && !f.dangers.length)) return unknown;
      const d = f.dangers.find((d) => d.market && ps.some((p) => p.market === d.market));
      // No trade of the account, and still the one that is in trouble.
      if (!d && f.also && bareIdea(f.also)) return a;
      return d
        ? reply(first(d.words), 'answer', '', null, d.market)
        : reply(say('No single open trade has a warning right now', 'Für keinen einzelnen Trade liegt gerade eine Warnung vor'));
    }
    case 'stops': {
      if (!ps) return unknown;
      if (!ps.length) return none();
      const known = ps.filter((p) => p.guardsRead === 'known');
      const open = known.filter((p) => coverOf(p).is !== 'whole');
      const bare = open.filter((p) => coverOf(p).is === 'none');
      const unread = ps.filter((p) => p.guardsRead !== 'known');
      /** "Which trades have no stop" is asked of all of them, and one that couldn't be read is never passed over. */
      const besides = (rest: readonly Position[]) => {
        const [weak, dark] = [rest, unread].map((some) => [...new Set(some.map((p) => coin(p.market)))].join(', '));
        return (
          (weak ? say(`. Also not fully covered: ${weak}`, `. Auch nicht ganz gedeckt: ${weak}`) : '') +
          (dark ? say(`. Stop loss unknown: ${dark}`, `. ${stopDe} unbekannt: ${dark}`) : '')
        );
      };
      if (bare.length) {
        // The one that is offered its stop is the one that "Am I safe?" offers it for. A cost isn't asked here, and it would change under the reader.
        const named = dearest(bare[0]!.market, f);
        const lead = bare.find((p) => sameMarket(p.market, named)) ?? bare[0]!;
        const name = coin(lead.market);
        const words = de
          ? `Ohne ${stopDe}: ${bare.map((p) => coin(p.market)).join(', ')}`
          : trimEnd(bareTradesLine(bareTradesOf(bare, f), 'own', true)!.words);
        const set = askNoStopButton(lead.side, de);
        return reply(
          words + besides(open.filter((p) => !bare.includes(p))),
          'no',
          '',
          bare.length > 1 ? (de ? `${set}: ${name}` : `${set} for ${name}`) : set,
          lead.market,
        );
      }
      const [missing, ...others] = open;
      const also = besides(others);
      if (!missing)
        return !unread.length
          ? besideThem(
              reply(
                say('Every open trade has a stop for the full size', 'Jeder offene Trade hat einen Stopp für die ganze Position'),
                'yes',
              ),
              f,
              q,
              unknown,
            )
          : unknown;
      const name = coin(missing.market);
      const guard = stopNoun(missing.side);
      const is = coverOf(missing);
      const fired = is.is === 'fired';
      if (is.is === 'unsure')
        return reply(
          say(`Your ${name} trade has a ${guard} you can’t count on: ${unsureSays(is, guard)}`, unsureDe(is, name)) + also,
          'no',
          '',
          null,
          missing.market,
        );
      return reply(
        (fired
          ? say(
              `The ${guard} on ${name} fired but the trade is still open`,
              `Der ${stopDe} für ${name} wurde ausgelöst, der Trade ist noch offen`,
            )
          : say(`Your ${name} trade has no ${guard} covering the full trade`, `Bei ${name} fehlt ein ${stopDe} für die ganze Position`)) +
          also,
        'no',
        '',
        null,
        missing.market,
      );
    }
    case 'sold':
      return soldReply(f, de);
    case 'liquidation': {
      if (!ps) return unknown;
      if (!ps.length) return none();
      let closest: Position | undefined;
      for (const p of ps) {
        if (p.unread?.includes('liquidation')) return unknown;
        if (p.noLiquidation) continue;
        if (!valid(p.room) || !valid(p.liquidation)) return unknown;
        if (!closest || cmp(p.room, closest.room!) < 0) closest = p;
      }
      if (!closest)
        return reply(
          f.also && !holdsNone(f.also)
            ? say(
                'No open trade of your own has a liquidation price at its current size',
                'Bei der aktuellen Größe hat keiner deiner eigenen Trades einen Zwangsschließungskurs',
              )
            : say(
                'No open trade has a liquidation price at its current size',
                'Bei der aktuellen Größe hat kein Trade einen Zwangsschließungskurs',
              ),
        );
      const name = coin(closest.market),
        price = amount(closest.liquidation!, de),
        // Never farther than it is.
        room = mul(closest.room!, '100', 'floor'),
        distance = grouped(round(room, cmp(room, '1') < 0 ? 2 : 1, 'floor'), de ? '.' : ',', de ? ',' : '.');
      return reply(
        say(
          `${name} is closest to liquidation at ${price}, ${distance}% away`,
          `${name} ist der Zwangsschließung bei ${price} am nächsten, mit ${distance} % Abstand`,
        ),
        'answer',
        '',
        null,
        closest.market,
      );
    }
    case 'orders': {
      // None of those in pieces waits at a limit, so a list of them that can't be read says nothing against the limit orders.
      const running = q.limits ? 0 : f.running === undefined ? 0 : f.running;
      if (!f.orders || running === null) return unknown;
      const n = running + f.orders.filter((o) => o.role !== 'stop' && o.role !== 'target' && (!q.limits || o.kind === 'limit')).length;
      const kind = (q.limits ? say('limit order', 'Limitauftr') : say('order', 'Auftr')) + (n === 1 ? say('', 'ag') : say('s', 'äge'));
      return reply(
        say(
          `You have ${n} open ${kind} excluding stop losses and take profits`,
          `Du hast ${n} ${n === 1 ? 'offenen' : 'offene'} ${kind} ohne Stopps und Kursziele`,
        ),
      );
    }
    case 'transfers': {
      if (!f.moves) return unknown;
      const moves = f.moves.filter((m) => !q.move || q.move === m.kind);
      const active = moves.filter((m) => m.endedAt === null);
      if (active.some((m) => m.unread)) return unknown;
      if (active.length) return reply(say(`${active.length} transfers are unfinished`, `${active.length} Überweisungen sind noch offen`));
      const last = moves.reduce<Move | undefined>(
        (latest, next) => (!latest || next.startedAt > latest.startedAt ? next : latest),
        undefined,
      );
      if (!last) return reply(say('No matching transfers are listed', 'Es sind keine passenden Überweisungen verzeichnet'));
      if (last.unread || last.elsewhere) return unknown;
      return last.state === 'arrived'
        ? reply(say('The last matching transfer arrived', 'Die letzte passende Überweisung ist angekommen'))
        : reply(say('The last matching transfer didn’t arrive', 'Die letzte passende Überweisung kam nicht an'));
    }
    case 'balance':
    case 'withdrawable': {
      if (intent === 'balance' && !q.trading && f.whole !== undefined) return everything(f.whole, f.equity, de) ?? unknown;
      const value = intent === 'balance' ? f.equity : f.withdrawable;
      if (!valid(value)) return unknown;
      // The worth as Home writes it. What can leave is never said higher than it is.
      const v = intent === 'balance' ? (sign(value) < 0 ? '−' : '') + cost(value, de) : cents(value, de, 'floor');
      return reply(
        intent === 'balance'
          ? say(`Your trading account is worth ${v}`, `Dein Handelskonto ist ${v} wert`)
          : say(`You can withdraw ${v} now`, `Du kannst jetzt ${v} abheben`),
      );
    }
    case 'fees':
    case 'funding':
    case 'result': {
      if (f.pastUnread)
        return reply(
          say('Your past trades can’t be read right now', 'Deine bisherigen Trades können gerade nicht gelesen werden'),
          'cant tell',
          // the engine names its lists in English alone
          say(f.pastUnread, ''),
        );
      if (f.lacks === 'network fee' || (intent !== 'funding' && f.sums?.missingFees))
        return {
          ...unknown,
          why: say('A network fee from that time isn’t known', 'Eine Netzwerkgebühr aus dieser Zeit ist nicht bekannt'),
        };
      if (f.lacks) return { ...unknown, why: say(f.lacks, '') };
      // Funding that was taken and isn't told yet is no reason to say that nothing was paid.
      if (intent === 'funding' && f.sums?.pending && !sign(f.sums.funding)) return unknown;
      const value = intent === 'result' ? f.sums?.earned : f.sums?.[intent];
      if (!valid(value) || (intent === 'result' && f.sums?.blind?.length)) return unknown;
      const v = cost(value, de),
        when = periods[q.when][de ? 1 : 0];
      if (intent === 'result') {
        // Only what is closed is in this sum, while the day's limit and the account's worth also move with what is still open.
        const open = f.positions?.length ? say(', open trades not counted', ', offene Trades nicht mitgezählt') : '';
        if (!sign(value))
          return reply(
            say(
              `You broke even ${when}, trading fees already included`,
              `Du hast ${when} weder Gewinn noch Verlust gemacht, Kosten sind schon drin`,
            ) + open,
          );
        const loss = sign(value) < 0;
        return reply(
          say(
            `You ${loss ? 'lost' : 'made'} ${v} ${when}, trading fees already included`,
            `Du hast ${when} ${v} ${loss ? 'verloren' : 'verdient'}, Kosten sind schon drin`,
          ) + open,
        );
      }
      const what = intent === 'fees' ? say('fees', 'Gebühren') : say('holding payments', 'Haltekosten');
      const paid = sign(value) <= 0;
      return reply(
        say(
          `You ${paid ? 'paid' : 'received'} ${v} in net ${what} ${when}`,
          `Du hast ${when} netto ${v} an ${what} ${paid ? 'gezahlt' : 'erhalten'}`,
        ),
      );
    }
    case 'runway':
    case 'bills': {
      const c = f.cover;
      if (!c || !valid(c.short))
        return reply(
          say(
            'I need your bills and the money set aside outside trading to check that',
            'Dafür brauche ich deine Rechnungen und dein Geld außerhalb des Handels',
          ),
          'cant tell',
        );
      const next = c.next && !de ? `Next: ${c.next.name}, ${cents(c.next.amount, de, 'ceil')}, ${dueIn(c.next.days)}` : '';
      if (sign(c.short) > 0) {
        const words = billsShortWords(c.short, de),
          offer = f.safe?.moveOffer?.amount,
          move = valid(offer) ? cents(offer, de, 'floor') : null;
        if (!move) return reply(words, 'no', next);
        // The offer Home makes for the same bills.
        const why = [say(`You can move ${move} out now`, `${move} kannst du jetzt herausnehmen`), next].filter(Boolean).join('. ');
        return { ...reply(words, 'no', why, say(`Move ${move}`, `${move} verschieben`)), safe: true };
      }
      const date = c.through;
      if (!date) return unknown;
      return reply(
        say(
          `Money outside trading covers the bills you entered through ${date}`,
          `Dein Geld außerhalb des Handels deckt die eingetragenen Rechnungen bis ${date}`,
        ),
        'yes',
        next,
      );
    }
  }
}

export function sentence(r: Reply): string {
  const say = (text: string) => (/[.!?]$/.test(text) ? text : text + '.');
  return r.why ? say(r.words) + ' ' + say(r.why[0]!.toUpperCase() + r.why.slice(1)) : say(r.words);
}
