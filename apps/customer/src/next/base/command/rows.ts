/** What can be found, in which order, and what can be done with each. No state: the same text and the same account give the same rows. */
import { PUBLIC_ACCOUNT } from '../first-words.ts';
import { alsoNow } from '../also.ts';
import { doubtsOf, heldWords, holdsNone } from '../also-said.ts';
import { dayOf } from '../day.ts';
import { readAt } from '../old.ts';
import type { AccountPicture } from './account-picture.ts';
import { unavailableKept } from '../kept-of.ts';
import { accountQuestion, ENDS_ONE } from './account-question.ts';
import { dealAsked } from './deal-asked.ts';
import { questionsOn } from './suggestion.ts';
import { soundsLikeQuestion } from './shared-words.ts';
import { orderEditProblem } from '../order-edit.ts';
import { orderType } from '../distance.ts';
import { waitingSize } from '../waiting-size.ts';
import { canOfferFix, coverAll, coversRest, currentPosition } from '../cover.ts';
import { stopAction, stopCap, stopNoun } from '../stop-words.ts';
import { lastDid } from './did.ts';
import type {
  Danger,
  Draft,
  Known,
  Live,
  Market,
  MarketId,
  Order,
  OwnWallet,
  Plug,
  Position,
  Refused,
  Said,
  Time,
  Trade,
} from '../../plug.ts';
import type { MoneyDraft, Where } from '../../plug/money.ts';
import type { PersonOrder } from '../../plug/person.ts';
import type { SaleAsk } from './sale.ts';
import type { WaitLook } from '../../plug/waits.ts';
import type { Visit } from '../house.ts';
import { borrowedNow, lookOnlyWords } from '../borrowed.ts';
import { abs, cmp, div, mul, plain as short, round, sub } from '../dec.ts';
import { dollars } from '../dollars.ts';
import { KEEPS, lineOf, readFor } from './copied.ts';
import { deeds, room, topics } from './deeds.ts';
import { price, size } from '../format.ts';
import { lastPress } from '../last-press.ts';
import { asksWatch, newWithTrail, trails } from './newer-lines.ts';
import { newWithTargets, readTargets, severalTargets } from './several-targets.ts';
import { term } from './terms.ts';
import { manualFits, manualNamed, manualPlaces, manualTitled, pageAsked, pageHow } from '../manual.ts';
import { OPEN_PLACES } from '../open-pages.ts';
import { addsTo, changesOrder } from './what-is-there.ts';
import { asksAfford, ordinary } from './ordinary.ts';
import { morningRow } from './morning-said.ts';
import { lacking, overTime, readOverTime, spreads } from './over-time.ts';
import { ownSale, ownThing, plainSale } from './own-sale.ts';
import { ADDRESS, fill, plainly, soundsLikeATrade, usedIn, USING, wordProblem, blanksOf } from './lines.ts';
import { type Shelf, callsOf, label, shelf } from './markets.ts';
import { BEGUN, EXACT, GAPPED, INSIDE, NEAR, type Names, type Tier, WORDS, fits, inBoth, namedOnce, speaksOf, typedOf } from './match.ts';
import { plain } from './plain.ts';
import { examplesOf, isPersonalWord, type Mine, type Word } from './mine.ts';
import { asksWhichDollars, badNumberIn, numbersIn, pricesMeant, unclearDollars } from './numbers.ts';
import { alsoCalled, heard, inTheirWords } from './heard.ts';
import { asksHow, asksToDo, inOurWords } from './our-words.ts';
import { asksLeverage, asksMissed, asksNext, asksPastWithdrawal, asksTaxes, asksWhatLeaves, questionOf } from './question-words.ts';
import { ownMoney } from './own-money.ts';
import { STOP_ENTRY, typedRow, typedToo, WHAT_IF } from './typed.ts';
import { billRow, potRow } from './bill-said.ts';
import { dateRows, isDate } from './date-said.ts';
import { closeBy } from './close-by.ts';
import { didYouMean } from './did-you-mean.ts';
import { OWN_TILLS, PAYS_ME, placesNamed } from './room-names.ts';
import { feltRow } from './felt.ts';
import { several } from './several.ts';
import { soundAlikeFor, soundAlikeForTyped, type SoundAlike } from './sound-alike.ts';
import { wished } from './wished.ts';
import { asksHeld, CHOICES } from './which.ts';
import { amountOf, describe, meaning } from './words.ts';
import { around } from '../around.ts';
import { keys } from '../keys.ts';

// ---------------------------------------------------------------- what the product gives

/** A room, a setting or a page of help of the product around the box. */
export interface Place {
  id: string;
  title: string;
  /** `manual`: a page that explains something, so what does it always stands above it. `scan`: one the person saved. Its title is their own word for it, so it never comes before a market or an order of the same name. */
  kind: 'room' | 'setting' | 'help' | 'scan' | 'manual';
  /** What people call it besides its title. Typed whole, any of these is this place, before whatever else has the word in it. */
  called?: readonly string[];
  /** Typed whole, its title or any of these is this place and nothing else: no answer, trade, form or person stands above it. */
  whole?: readonly string[];
  /** A whole phrase with a dynamic preview. If the preview changes Enter must wait for another choice. */
  matches?(whole: string): boolean;
  notify?: { on?: boolean; title: string; run(): void };
  /** Repeat must show today's targets before changing a research workspace. */
  previewOnRepeat?: string;
  /** Refresh only a visible preview. Its targets, not a count of unrelated gaps, decide whether Enter still means the same thing. */
  updates?: Pick<Live<unknown>, 'watch'>;
  previewKey?(): string;
  openScan?(): void;
  chartPreview?: { text: string; select: string };
  /** A scan with no saved chart setup offers its chart action by full name, Actions or short word only. */
  exactScan?: boolean;
  /** Other words that lead here. */
  also?: string;
  /** What it says now, for a setting: "on". */
  now?(): string;
  go(): void;
  /** True for a switch: the box stays open and the row shows the new state. */
  stays?: boolean;
  /** Why it can't be opened right now. It is still found by its name, and says this. */
  off?: string;
}
export interface First {
  words: string | null;
  press?: { title: string; move: MoneyDraft } | { title: string; bring(): Promise<string | null> };
}
export interface Host {
  /** The market in front of the person. It is read once, when the box opens. */
  here(): MarketId | null;
  /** Puts a market in front. */
  open(market: MarketId): void;
  places?: readonly Place[] | (() => readonly Place[]);
  /** Reads the whole text as something of the product itself: on the desk, "btc 1m 15m 4h with book". Null when it isn't that. */
  says?(text: string): Place | null;
  /** "Send anna 20": the form that pays by name, with that in it. Home and the phone draw that form in Search themselves. */
  pay?(text: string): Place | null;
  /** What stands over it, where that isn't a desk. */
  saidAs?: string;
  /** These words name something this screen hasn't, and where that is: "That is on the desk, on a computer". */
  elsewhere?(text: string): string | null;
  /** Puts these markets on the charts beside the main one, in this order. `off` says why it can't. Without it the box only lists them. */
  beside?(markets: readonly Market[]): Place;
  /** Goes to a room, also to a part of it. Without it only the rooms in `places` open, and only as a whole. */
  visit?(to: Visit): void;
  /** The product's own review for a move of money. Without it the box shows what `plug.money.review` says as a sheet. */
  money?(draft: MoneyDraft): void;
  /** What has to happen before that move can go, where its review offers it in one press. Null: there is nothing that helps, or nothing is missing. */
  before?(draft: MoneyDraft): string | null;
  /**
   * The same as a press, for the box's own sheet: a move that gets a review of its own, or `bring`, which answers why it couldn't. Without either only the
   * words help. Null: nothing comes first.
   */
  first?(draft: MoneyDraft): First | null;
  /** The place a payment to somebody leaves from where the sentence names none, as the forms choose it: the wallet where it can pay. */
  pays?(asset: string): Where;
  /** The product's own review for selling a coin of the wallet. Without it those words stay an order for the market. */
  sale?(ask: SaleAsk): void;
  /** The product's own form for a change to the account. Without it the box asks in a sheet, and leads to the room for a password. */
  person?(to: { do: PersonOrder['do']; id?: string }): void;
  /** The product's own review window. Without it the box shows the review itself. Either way nothing is sent from here. */
  review?(draft: Draft): void;
  /** Open the same protective stop editor or review as the current account notice. */
  prepareStop?(line: import('../../plug/lines.ts').Line): void;
  /** An order was answered while the box was closed. Say it where the person is. */
  told?(words: string, good: boolean): void;
  /** Its own review says what was sent (did.ts), so nothing counts as changed before that. */
  tells?: true;
  /** Opens the page of a whole morning, with what was said of it. Absent where there is no such page. */
  morning?(said: string, seen: Seen): void;
  /** Puts the cursor in the field that reads a public address, for whoever has no account here. Absent where nothing reads one. */
  own?: (() => void) | undefined;
  /** "Buy solana" means the coin, to own it. On the desk it may as well be the future, so there the line asks. */
  owns?: true;
  /** Apply this room's trade defaults after reading a line. */
  terms?(said: Said): Said;
  /** A new ticket setting can change the order offered under the same words. */
  tradeSettings?(market: MarketId): readonly Live<unknown>[];
}

// ---------------------------------------------------------------- a row

/** A line that was read as a trade. */
export interface Line {
  is: 'line';
  /** What was asked of the plug. It differs from the typed text when an own word or a spoken name was filled in. */
  line: string;
  said: Said;
  /** Where its market came from. `slip`: typed with a mistake, so Enter first corrects the text. */
  from: 'typed' | 'here' | 'only' | 'slip';
  /** With `slip`: the whole text, corrected. */
  fixed: string | null;
  word: string | null;
  missing: string | null;
}
export type Thing =
  | { is: 'market'; market: Market }
  | { is: 'position'; position: Position; market: Market | null }
  | { is: 'order'; order: Order; market: Market | null }
  | { is: 'trade'; trade: Trade; market: Market | null }
  | { is: 'danger'; danger: Danger; market: Market | null }
  | { is: 'place'; place: Place }
  | { is: 'word'; word: Word }
  | { is: 'look'; address: string }
  | { is: 'more'; line: string; ask?: string }
  | { is: 'step' }
  | Line;
export interface Row {
  /** The same thing always has the same id: "market:BTC-PERP", "position:BTC-PERP". */
  id: string;
  title: string;
  /** The title is written to the last digit already, as Home writes it: "$1,543.1" is a price by its market's step, and no screen adds a cent. */
  exact?: true;
  note: string;
  /** The person's own word for it. */
  word: string | null;
  thing: Thing;
  /** Why it can't be done right now, in a few words. */
  off: string | null;
  /** It was here when the list was drawn, and isn't any more. It keeps its place, and can't be pressed. */
  gone?: boolean;
  /** What Enter would mean. When this changes under the finger, the press doesn't count. */
  means: string;
  /** The figure its button leads to and only the review shows: a price, or the share of a trade. It follows the market: a small step of it is no change of meaning. */
  offers?: string;
  /** The amount its button names. It follows the market too, and is drawn anew, but only a real step of it is a change of meaning. */
  costs?: string;
  /** For a `step`: what it does. */
  do?: Do;
  /** For a `step` with several things to do: the first is Enter. */
  acts?: readonly Act[];
  /** It was read from exactly the typed text: an answer, an alert, a move of money. */
  typed?: true;
  /** The command has a payment route. Even a refusal belongs to it. */
  moneyRoute?: true;
  /** The text only names several markets, or is the whole name of this row: no other answer to the same words takes its place. */
  named?: true;
  /** Is the figure in the title good or bad for the person? Never the only sign: it carries + or − too. */
  tone?: 'up' | 'down';
  /** The markets its figure follows. The box keeps it fresh by itself. */
  of?: readonly MarketId[];
  /** What its figure is read from, when it is only read while somebody watches it: the box does so for as long as the row stands. */
  from?: Pick<Live<unknown>, 'watch'>;
  /** Quiet teen/ten sound-alike offer (e.g. "or $15?") for spoken inputs only; never blocks and never set for typed text. */
  soundAlike?: SoundAlike;
  /** For an answer about the whole account: what a screen draws under the sentence. */
  picture?: AccountPicture;
  /** For an order that waits: everything a screen can draw of it, and whole lines to go on with. */
  wait?: WaitLook;
  next?: readonly string[];
}
export interface Group {
  title: string;
  /** The title answers what was typed ("That is on the desk, on a computer"), so it stands there also where a list has no headings. */ says?: true;
  rows: readonly Row[];
}

// ---------------------------------------------------------------- what can be done

export interface Field {
  id: string;
  label: string;
  first: string;
  hint?: string;
  /** May stay empty. */ free?: true;
}
/** `go`: what the button says. `grave`: something is lost or leaves, so plain Enter doesn't confirm it. `until`: after that it counts no more. `note` may have several lines. */
export interface Ask {
  title: string;
  note?: string;
  go?: string;
  grave?: true;
  until?: Time;
  fields: readonly Field[];
  done(values: Readonly<Record<string, string>>): Do | { field: string; words: string };
}
/** There is no "send" here. Whatever moves money can only become a draft for the one review. */
export type Do =
  | { to: 'review'; draft: Draft }
  | { to: 'line'; text: string; select?: string }
  | { to: 'go'; run(): void }
  /** Shows at once. What is only refused later comes out of `run`, and is said then. */
  | { to: 'stay'; run(): void | Promise<Refused | null>; undo?: Undo; said?: string }
  | { to: 'ask'; ask: Ask }
  | { to: 'copy'; text: string }
  | { to: 'look'; address: string | null }
  /** Worked out at the press and not before. */
  | { to: 'late'; make(): Do }
  /** Something that takes a moment and says what came of it. */
  | { to: 'work'; run(): Promise<Do>; /** What it does meanwhile, where that takes some seconds. */ words?: string }
  /** `over`: no answer, and nothing to press again, so the window it was sent from closes. */
  | { to: 'told'; words: string; good: boolean; field?: string; undo?: Undo; stays?: true; over?: true }
  | { to: 'save'; name: string; type: string; text: string };
/** `words` goes behind "Undo". `still`: false when there is nothing to undo, for example because the change was never confirmed. */
export interface Undo {
  words: string;
  do: Do;
  still?(): boolean;
}
export interface Act {
  id: string;
  /** Other words for this action in the filter. */
  also?: string;
  title: string;
  /** Works while the box is open, also with the list of actions closed. */
  key?: 'enter' | 'mod+enter' | 'alt+enter' | 'mod+s' | 'mod+c' | 'mod+shift+f' | 'mod+.' | 'mod+z';
  danger?: true;
  off?: string;
  do: Do;
}

// ---------------------------------------------------------------- reading

export interface Seen {
  plug: Plug;
  host: Host;
  mine: Mine;
  here: MarketId | null;
  /** Taken once when the box opens, so that the order of the markets stands still. */
  volume: ReadonlyMap<MarketId, number>;
  now(): Time;
  places(): readonly Place[];
  undo(): Undo | null;
  /** Competing N-best transcripts from on-device speech capture, when the current line was spoken. */
  alternatives?(): readonly string[];
  /** True while the current line came from on-device speech capture. */
  spoken?(): boolean;
}
const NONE: readonly never[] = [];
export const val = <T>(k: Known<T> | undefined): T | null => (k && 'value' in k ? k.value : null);
const watched = lastPress();
export const list = <T>(l: Live<readonly T[]> | undefined): readonly T[] => (l ? val(l.read()) : null) ?? NONE;
export const marketsOf = (plug: Plug): Shelf => shelf(list(plug.markets));
/** What was typed, in the words and the prices that are read from here on: "stop 45.000" beside Bitcoin at 47,000 is 45000. */
export function meantBy(plug: Plug, typed: string, here: MarketId | null = null): string {
  const { calls, said } = marketsOf(plug),
    mark = (id: MarketId | undefined): string | null => (id === undefined ? null : (val(plug.quotes.read())?.[id]?.mark ?? null));
  return pricesMeant(heard(typed), (word) => mark((calls.get(word) ?? said.get(word))?.[0]?.id), here === null ? null : mark(here));
}
/** From every room, so no room has to name it. */
const AROUND: Place = {
  id: 'around',
  title: 'Show me around',
  kind: 'help',
  also: 'tour intro onboarding welcome start guide how does this work learn tutorial first steps new here',
  go: () => around.show(),
};
export const placesOf = (h: Host): readonly Place[] => {
  const own = (typeof h.places === 'function' ? h.places() : h.places) ?? NONE;
  return [...own, ...(around.offers() ? [AROUND] : []), ...OPEN_PLACES, ...manualPlaces()];
};

/** What the box can't tell right now. An empty list must never look like "you have nothing". */
export function missing(plug: Plug, typed = ''): string[] {
  const out: string[] = [];
  // Somebody who isn't signed in has nothing here that failed: there is one step to take, and it is the first row.
  // Over an account that somebody only looks at, its trades stand right there: a sign-in shows no more of them.
  const looks = plug.mode === 'watching' ? plug.borrowed : undefined;
  // The account of a typed address opens without one.
  if (ADDRESS.test(typed.trim()) && plug.markets.read().is !== 'unknown' && val(plug.who.read())?.as === 'visitor') return [];
  if (looks || val(plug.who.read())?.as === 'visitor')
    return plug.markets.read().is === 'unknown'
      ? ['The markets can’t be read right now.']
      : [looks ? lookOnlyWords(looks.address) : 'Sign in to see your positions and orders.'];
  for (const [name, live] of [
    ['markets', plug.markets],
    ['positions', plug.positions],
    ['orders', plug.orders],
  ] as const) {
    const k = live.read();
    if (k.is === 'unknown') out.push(`Your ${name} can’t be read right now.`.replace('Your markets', 'The markets'));
  }
  return out;
}
export const loading = (plug: Plug): boolean => [plug.markets, plug.positions, plug.orders].some((l) => l.read().is === 'loading');

const row = (s: Seen, id: string, title: string, note: string, thing: Thing, means = id, off: string | null = null): Row => ({
  id,
  title,
  note,
  thing,
  means,
  off,
  word: s.mine.wordFor(id),
});
const step = (s: Seen, id: string, title: string, note: string, act: Do, off: string | null = null): Row => ({
  ...row(s, `step:${id}`, title, note, { is: 'step' }, act.to === 'review' ? `${id}|${meaning(act.draft)}` : id, off),
  do: act,
});

export function marketRow(s: Seen, m: Market, by: Shelf['by']): Row {
  const name = m.name && m.name !== m.base ? `${m.name}, ` : '';
  // Bitcoin is there twice: to own, and to go long or short on. Which one it is stands in words.
  return row(s, `market:${m.id}`, label(m, by), name + (m.kind === 'spot' ? 'the coin itself' : name ? 'future' : `${m.group} future`), {
    is: 'market',
    market: m,
  });
}
/** A size as the lists write it: 0.25, not 0.25000. */
const bare = (x: string): string => (x.includes('.') ? x.replace(/\.?0+$/, '') : x);
function positionRow(s: Seen, p: Position, by: Shelf['by']): Row {
  const m = by.get(p.market) ?? null;
  return row(
    s,
    `position:${p.market}`,
    `${m ? label(m, by) : p.market} ${p.side}`,
    `${m ? bare(size(p.size, m.sizeStep)) : p.size} ${m?.base ?? ''}`.trim(),
    { is: 'position', position: p, market: m },
    `position:${p.market}|${p.side}`,
  );
}
function orderRefLabel(o: Order): string | null {
  if (o.venueId) return o.venueId;
  if (!o.id) return null;
  return o.id.length > 14 ? `${o.id.slice(0, 6)}…${o.id.slice(-4)}` : o.id;
}
const REF_VERBS = new Set(['cancel', 'order', 'orders', 'stop', 'target', 'edit', 'change', 'open', 'show', 'find', 'ref']);
function orderRefFit(typed: string, o: Order): Tier | null {
  const trimmed = typed.trim().toLowerCase();
  if (trimmed.length < 4) return null;
  const parts = trimmed.split(/\s+/);
  let candidate = trimmed;
  if (parts.length > 1) {
    const rest = parts.filter((p) => !REF_VERBS.has(p));
    if (rest.length !== 1) return null;
    candidate = rest[0]!.replace(/^#/, '');
  } else {
    candidate = trimmed.replace(/^#/, '');
  }
  if (candidate.length < 4) return null;
  const bare = candidate.startsWith('0x') ? candidate.slice(2) : candidate;
  let best: Tier | null = null;
  const take = (tier: Tier) => {
    if (best === null || tier < best) best = tier;
  };
  for (const ref of [o.venueId, o.id]) {
    if (!ref) continue;
    const r = ref.toLowerCase();
    const rBare = r.startsWith('0x') ? r.slice(2) : null;
    if (r === candidate || (rBare !== null && bare.length >= 6 && rBare === bare)) return EXACT;
    if (r.startsWith(candidate) || (rBare !== null && bare.length >= 4 && rBare.startsWith(bare))) take(BEGUN);
    else if (candidate.length >= 6 && r.includes(candidate)) take(INSIDE);
  }
  return best;
}
function orderRow(s: Seen, o: Order, by: Shelf['by']): Row {
  const m = by.get(o.market) ?? null,
    left = waitingSize(o),
    at = o.trigger ?? o.price;
  // The name the open orders give it. Only an entry says its side as well.
  const type = orderType(o).toLowerCase(),
    what = type === 'stop entry' ? `${o.side} ${type}` : type === 'limit' || type === 'market' ? `${o.side} order` : type;
  const ref = orderRefLabel(o);
  const sub = [
    `${m ? bare(size(left, m.sizeStep)) : left}${at ? ` at ${m ? price(at, m.priceStep(at)) : at}` : ''}`,
    o.waitsFor ? 'waiting' : null,
    o.stop ? `stop ${m ? price(o.stop, m.priceStep(o.stop)) : o.stop}` : null,
    ref,
  ]
    .filter(Boolean)
    .join(' · ');
  return row(
    s,
    `order:${o.id}`,
    `${m ? label(m, by) : o.market} ${what}`,
    sub,
    { is: 'order', order: o, market: m },
    `order:${o.id}|${o.side}|${o.size}|${o.price}|${o.trigger}`,
  );
}
function tradeRow(s: Seen, t: Trade, by: Shelf['by']): Row {
  const m = by.get(t.market) ?? null,
    p = (x: string): string => (m ? price(x, m.priceStep(x)) : x);
  return row(s, `trade:${t.id}`, `${m ? label(m, by) : t.market} ${t.side}, closed`, `${p(t.entry)} to ${p(t.exit)}`, {
    is: 'trade',
    trade: t,
    market: m,
  });
}
function dangerRow(s: Seen, d: Danger, by: Shelf['by']): Row {
  return row(
    s,
    `danger:${d.kind}:${d.market ?? ''}`,
    d.words,
    '',
    { is: 'danger', danger: d, market: d.market ? (by.get(d.market) ?? null) : null },
    `danger:${d.kind}:${d.market}|${meaning(d.fix)}`,
  );
}
/** The row that stands in for every warning while nobody can say what is at risk now. */
export const UNREAD = 'danger:unread';
/**
 * What can hurt them now. Null: the trades, the orders or the prices behind it are of before, so no loss of then is an answer. The list alone can't tell:
 * offline it keeps standing with the figures of the last reading.
 */
function dangersNow(plug: Plug): readonly Danger[] | null {
  const all = plug.dangers.read();
  return all.is === 'known' && plug.positions.read().is === 'known' && plug.orders.read().is === 'known' ? all.value : null;
}
/** Says that, and when it was read last. That is a time of day: an age would stand still for as long as nothing arrives. No figure of then goes with it. */
function unreadRow(s: Seen, names: Shelf, id = UNREAD): Row {
  const all = s.plug.dangers.read(),
    reads = [all, s.plug.positions.read(), s.plug.orders.read()],
    was = id === UNREAD ? undefined : list(s.plug.dangers).find((d) => `danger:${d.kind}:${d.market ?? ''}` === id),
    m = was?.market ? names.by.get(was.market) : undefined,
    at = Math.min(...reads.flatMap((k) => ('at' in k ? [k.at] : [])));
  const title = m ? `${label(m, names.by)}: current risk can’t be confirmed` : 'Your current risk can’t be confirmed';
  return row(
    s,
    id,
    !reads.some((k) => k.is === 'unknown') && reads.some((k) => k.is === 'loading') ? 'Reading your account…' : title,
    'value' in all && at > 0 && Number.isFinite(at) ? `last read ${readAt(at, s.now())}` : '',
    { is: 'step' },
    `${id}|unread`,
  );
}
export const placeRow = (s: Seen, p: Place): Row => {
  const id = `place:${p.id}`,
    note = p.now?.() ?? '';
  if (p.kind !== 'scan' && !p.matches) return row(s, id, p.title, note, { is: 'place', place: p }, id, p.off ?? null);
  // Under the same id it may have been given another name or other conditions since it was drawn, and then the press doesn't count.
  const means = JSON.stringify([id, p.title, p.previewKey?.() ?? note, p.off, p.notify?.title]);
  return {
    ...row(s, id, p.title, note, { is: 'place', place: p }, means, p.off ?? null),
    ...(p.updates ? { from: p.updates } : {}),
    exact: true,
  };
};
const wordRow = (s: Seen, w: Word): Row => ({
  ...row(s, `word:${w.word}`, w.word, 'line' in w ? w.line.replace(/\{(\w+)\}/g, (_, b: string) => w.first[b] ?? '…') : w.title, {
    is: 'word',
    word: w,
  }),
  word: w.word,
});

/** Whoever makes an account beside one that they only look at has a copy of it by itself (`live/copy/visitor.ts`). */
export const COMES_ALONG = 'A new account starts with a copy of this one.';
const ORDERS =
  /\b(?:buy|sell|long|short|close|flatten|exit|flip|reverse|cancel|stops?|auto-?(?:sell|close)|targets?|limit|alert|withdraw|send|move|leverage)\b/;
const PLACES = {
  room: 'room go page',
  setting: 'setting settings',
  help: 'help how what',
  manual: 'manual help how what explain',
  scan: 'scan scans my saved',
} as const;
const GONE = 'Not there any more.';

/** Everything of the box itself that isn't about one thing. */
export function steps(s: Seen): { row: Row; also: string }[] {
  const out: { row: Row; also: string }[] = [],
    { plug } = s,
    add = (also: string, ...a: [id: string, title: string, note: string, act: Do, off?: string | null]): void => {
      out.push({ row: step(s, ...a), also });
    };
  const positions = list(plug.positions).length,
    orders = list(plug.orders).length,
    who = val(plug.who.read());
  const undo = s.undo(),
    last = lastRow(s);
  if (undo && (undo.still?.() ?? true)) add('take back revert mistake', 'undo', `Undo ${undo.words}`, '', undo.do);
  if (last) out.push({ row: last, also: 'again repeat last same' });
  // While they look at somebody else's account there is nothing of their own to get ready.
  if (who?.next && !(plug.borrowed && who.as === 'person') && !(who.next.allows && val(plug.person?.standing.read())?.is === 'frozen')) {
    const next = who.next;
    add('sign in start session connect wallet', 'next', next.words, who.blocked ?? '', { to: 'go', run: () => void next.start() });
  }
  // In every room where another account stands: "Leave it first" has to be something that can be typed.
  if (borrowedNow(plug))
    add(
      'leave back own mine stop watching looking borrowed',
      'mine',
      who?.as === 'visitor' ? 'Leave this account' : 'Back to your own account',
      '',
      {
        to: 'look',
        address: null,
      },
    );
  if (plug.mode !== 'watching') {
    if (positions)
      add(
        'flatten panic exit get me out all positions',
        'close all',
        'Close everything',
        `${positions} ${positions === 1 ? 'position' : 'positions'}, at market`,
        { to: 'review', draft: { do: 'close all' } },
      );
    if (orders)
      add('cancel remove all orders', 'cancel all', 'Cancel all orders', `${orders} ${orders === 1 ? 'order' : 'orders'}`, {
        to: 'review',
        draft: { do: 'cancel', orders: 'all' },
      });
    add('trade order long short buy sell new', 'trade', 'New trade', 'the whole trade in one line', { to: 'line', text: 'long ' });
    add('withdraw pay out money cash send', 'withdraw', 'Take money out', '', { to: 'line', text: 'withdraw ' });
  }
  add('address wallet paste watch follow see whale public', 'look', 'See any account', 'paste its address', {
    to: 'ask',
    ask: {
      title: 'See any account',
      note: 'Read only. Nothing can be traded from it.',
      fields: [{ id: 'address', label: 'Address', first: '', hint: '0x…' }],
      done: ({ address = '' }) =>
        ADDRESS.test(address.trim())
          ? seeAccount(s, address.trim())
          : { field: 'address', words: 'An address is 0x and 40 more characters.' },
    },
  });
  add('own short words alias save', 'word', 'Save a word of your own', '“scalp” for a whole trade', {
    to: 'ask',
    ask: askWord(wording(s), '', ''),
  });
  return out;
}
/**
 * A stop at 44,200 belongs to one trade; the word is for the next hundred. So a price that was typed becomes its distance, "stop 1.8%",
 * and the sheet shows it before anything is saved.
 */
function reusable(s: Wording, line: string): string {
  const d = s.plug.say(line, s.here).draft;
  if (d?.do !== 'open') return line;
  const start = d.price ?? s.plug.preview(d).price;
  if (!start) return line;
  // "500" was read as dollars here. On another market it could be coins, so the word says dollars.
  const words = line.split(' '),
    { size } = d,
    k =
      size.in === 'quote'
        ? words.findIndex(
            (x, i) => /^\d/.test(x) && amountOf(x) === size.amount && !/^(stop|sl|target|tp|at|to|limit|risk)$/i.test(words[i - 1] ?? ''),
          )
        : -1;
  if (k >= 0) words[k] = `$${words[k]}`;
  return words
    .join(' ')
    .replace(/\b(stop|sl|target|tp)(\s+(?:at\s+|to\s+)?)(\$?[\d.,]+k?)(?=$|[\s,])/gi, (all, what: string, _gap: string, x: string) => {
      const at = amountOf(x);
      if (!at) return all;
      const far = mul(div(abs(sub(at, start)), start, 'half-up'), '100', 'half-up'),
        p = round(far, cmp(far, '1') < 0 ? 2 : 1, 'half-up');
      return cmp(p, '0') > 0 ? `${what} ${short(p)}%` : all;
    });
}
/** What a word is made from, and whether a line that is no trade is a row of the box that asks. */
export interface Wording extends Pick<Seen, 'plug' | 'here' | 'mine'> {
  isRow(line: string, names: Shelf): boolean;
}
export const wording = (s: Seen): Wording => ({
  plug: s.plug,
  here: s.here,
  mine: s.mine,
  isRow: (line, names) => typedRow(s, names, line) !== null,
});
export function askWord(s: Wording, word: string, line0: string): Ask {
  const line = word ? line0 : reusable(s, line0),
    editing = word ? s.mine.word(word) : undefined;
  return {
    title: 'A word of your own',
    note:
      line !== line0
        ? 'Then “scalp btc 500” is this trade. A price became its distance, so that it fits the next one.'
        : 'Then “scalp btc 500” is this trade. The market and the size are what changes.',
    go: 'Save',
    fields: [
      { id: 'word', label: 'Word', first: word, hint: 'scalp' },
      { id: 'line', label: 'What it stands for', first: line, hint: 'long btc risk 200 stop 1% target 2r' },
    ],
    done: (v) => {
      const w = (v['word'] ?? '').trim().toLowerCase(),
        l = (v['line'] ?? '').trim(),
        names = marketsOf(s.plug),
        isMarket = (t: string): boolean => {
          const k = plain(t).replaceAll(' ', '');
          return names.own.has(k) || names.said.has(k);
        };
      const wrong = wordProblem(w, isMarket);
      if (wrong) return { field: 'word', words: wrong };
      // An own line may be edited with its blanks in it.
      const { line: shape, first: said } = blanksOf(l, isMarket),
        first = examplesOf(shape, said);
      if (!l || (!/\{\w+\}/.test(shape) && !soundsLikeATrade(shape) && !s.isRow(l, names)))
        return { field: 'line', words: 'Write it as you would type it.' };
      if (word && (!editing || !('line' in editing) || s.mine.word(word) !== editing))
        return { field: 'word', words: 'This word changed. Open it again to edit it.' };
      const was = s.mine.word(w);
      // Saving exactly the same line again is harmless. A new size can change only the examples, leaving the blanks identical.
      if (was && was !== editing) {
        if ('row' in was)
          return { field: 'word', words: 'That word is taken. Choose another or use “Forget its short word” on the original row.' };
        if (
          word ||
          was.line !== shape ||
          Object.keys(was.first).length !== Object.keys(first).length ||
          Object.entries(first).some(([key, value]) => was.first[key] !== value)
        )
          return {
            field: 'word',
            words: 'That word is taken. Choose another or search for “my words” and select “Change it…” in Actions.',
          };
      }
      const next: Word = { word: w, line: shape, first: { ...(was && 'first' in was ? was.first : {}), ...first } };
      if (isPersonalWord(next))
        return { field: 'line', words: 'Keys, recovery phrases, personal details and an amount to pay out can’t be saved.' };
      return {
        to: 'stay',
        said: `Saved. Type “${w}”${/\{market\}/.test(shape) ? `, or “${w} eth”` : ''}.`,
        run: () => {
          if (!was || was === editing) s.mine.keep(next);
        },
      };
    },
  };
}
function askAlias(s: Seen, r: Row): Ask {
  return {
    title: `A short word for ${r.title}`,
    fields: [{ id: 'word', label: 'Word', first: r.word ?? '', hint: 'b' }],
    done: (v) => {
      const w = (v['word'] ?? '').trim().toLowerCase(),
        names = marketsOf(s.plug);
      const wrong =
        wordProblem(w, (t) => names.own.has(t)) ??
        (s.mine.word(w) && s.mine.wordFor(r.id) !== w ? `“${w}” is already one of your words.` : null);
      if (wrong) return { field: 'word', words: wrong };
      const next: Word = { word: w, row: r.id, title: r.title };
      if (isPersonalWord(next)) return { field: 'word', words: 'Personal details and an amount to pay out can’t be saved.' };
      return { to: 'stay', run: () => void s.mine.keep(next) };
    },
  };
}
function askOrder(s: Seen, o: Order, m: Market | null): Ask {
  const priceKey = o.trigger ?? o.price ?? '';
  return {
    title: `Change the ${m?.base ?? o.market} order`,
    fields: [
      { id: 'price', label: 'Price', first: priceKey },
      { id: 'size', label: 'Size', first: o.size },
    ],
    done: (v) => {
      const problem = orderEditProblem(s.plug.orders.read(), o);
      if (problem) return { field: 'price', words: problem };
      const p = amountOf(v['price'] ?? ''),
        z = amountOf(v['size'] ?? '');
      if (!p) return { field: 'price', words: 'That isn’t a price.' };
      if (!z) return { field: 'size', words: 'That isn’t a size.' };
      const newPrice = cmp(p, o.trigger ?? o.price ?? '0') !== 0,
        newSize = cmp(z, o.size) !== 0;
      if (!newPrice && !newSize) return { field: 'price', words: 'Nothing changed yet.' };
      return {
        to: 'review',
        draft: { do: 'change order', orderId: o.id, ...(newPrice ? { price: p } : {}), ...(newSize ? { size: z } : {}) },
      };
    },
  };
}

// ---------------------------------------------------------------- a trade in one line

/** "Give me 500 dollars of eth" with "buy" in front, or the text as it was. */
const wants = (names: Shelf, text: string): string => wished(text, (w) => names.calls.has(w) || names.said.has(w));

function lineRow(s: Seen, typed: string, names: Shelf): Row | null {
  const theirs = ownSale(typed, (w) => !!(names.calls.get(w) ?? names.said.get(w))?.length) !== null || ownThing(typed) !== null,
    // "Dump my btc" is a sale like any other.
    text = addsTo(s, names, typed) ?? (theirs && !overTime(typed) ? plainSale(typed) : typed);
  if (changesOrder(text)) return null;
  // A stop that follows, several targets and an alert on an indicator have a row of their own.
  if ((trails(text) && !newWithTrail(text)) || (severalTargets(text) && !newWithTargets(text)) || asksWatch(text)) return null;
  // "Close my account" is about the account, also of whoever has one trade open.
  if (
    /^(?:please )?(?:close|delete|end|remove|stop|exit|freeze|lock|cancel) (?:my |the |this )?(?:whole )?(?:account|profile)\b/i.test(
      text.trim(),
    )
  )
    return null;
  const ownWords = ordinary(text, (w) => names.calls.has(w) || names.said.has(w));
  // A question beyond the vocabulary can still be an old price lookup, but never a trade.
  if (questionsOn(s.plug) && soundsLikeQuestion(text) && !ownWords) return null;
  const [first = '', ...more] = text.trim().split(/\s+/),
    own = s.mine.word(first),
    asked = own ? text : wants(names, text);
  let line = asked,
    word: string | null = null,
    missed: string | null = null,
    ghost = '';
  const spoken = Boolean(s.spoken?.());
  const alts = s.alternatives?.() ?? [];
  if (own && 'line' in own) {
    const f = fill(own, more.join(' '));
    line = f.line;
    word = own.word;
    missed = f.missing;
    ghost = f.ghost;
  } else if (!spoken && !ownWords && !soundsLikeATrade(asked) && !(spreads(s) && overTime(text))) return null;
  if (missed) {
    const said: Said = {
      draft: null,
      parts: [],
      problems: [{ field: 'size', words: missed, weight: 'stops' }],
      next: ghost ? [`${text.trimEnd()} ${ghost}`] : [],
    };
    return row(
      s,
      'line',
      text.trim(),
      line,
      { is: 'line', line, said, from: 'typed', fixed: null, word, missing: missed },
      'line|',
      missed,
    );
  }
  line = plainly(line, (t) => {
    const k = plain(t).replaceAll(' ', '');
    return names.own.has(k) || names.said.has(k);
  });
  const readLine = (l: string): Said => {
    const over = readOverTime(s, l, (x) => readHere(s, x, alts));
    if (over) return over;
    const parts = readTargets(s, l, readLine);
    if (parts) return parts;
    const follows = newWithTrail(l);
    if (!follows) return readHere(s, l, alts);
    const { away, stem } = follows,
      base = readHere(s, follows.line, alts),
      no = (words: string, next: readonly string[]): Said => ({
        draft: null,
        parts: base.parts,
        problems: [{ field: 'stop', words, weight: 'stops' }],
        next: [...next],
      });
    // Never a plain stop in its place without a word: it is offered, and the person takes it.
    if (val(s.plug.trails?.read() ?? { is: 'unknown', why: '' }) !== true)
      return no('The exchange here can’t hold a stop that follows the price.', away ? [follows.line] : []);
    if (!away)
      return no(
        'How many percent behind the price?',
        ['1', '2', '5'].map((x) => `${stem} trailing stop ${x}%`),
      );
    if (base.draft && base.draft.do !== 'open') return no('A stop that follows the price stands on an open trade.', []);
    return {
      ...base,
      draft: base.draft && { ...base.draft, trail: { by: 'percent', away } },
      next: base.next.map((n) => n.replace(`stop ${away}%`, `trailing stop ${away}%`)),
    };
  };
  let said = readLine(line);
  // Who says "buy" outside the desk wants to have it. Long and short stay words for futures. The reader asks which of the two is meant and
  // offers a line for each, with the market's own id in it: the coin's is taken, and what it goes on with stays in the words that were typed.
  if (s.host.owns && !said.draft && /^\s*(buy|get|purchase)\b/i.test(line)) {
    const asked = line.trimEnd(),
      // "Get" is said of many things; before an amount it is a purchase.
      buys = line.replace(/^\s*(?:get(?:\s+me)?|purchase)\s+(?=\$?\d)/i, 'buy ');
    if (buys !== line) {
      const rewritten = buys;
      said = readLine((line = buys));
      said = { ...said, next: said.next.map((n) => (n.startsWith(rewritten) ? asked + n.slice(rewritten.length) : n)) };
    }
    // Only its question which of the markets is meant is answered here. "How much?" and "500 or 300?" stay questions: an amount nobody said is never taken.
    const asksWhich = said.problems.some((p) => p.field === 'market' && p.weight === 'stops') && said.next.length > 1,
      own = asksWhich
        ? said.next.find((n) => n.split(/\s+/).some((w) => names.by.get(w)?.kind === 'spot' && !line.includes(w)))
        : undefined;
    if (own) {
      line = own;
      said = readLine(line);
      said = { ...said, next: said.next.map((n) => (n.startsWith(own) ? asked + n.slice(own.length) : n)) };
    }
  }
  // "Buy 500 of eth, actually no": it says that nothing is left of it, and offers nothing else.
  if (!said.draft && said.problems[0]?.words.startsWith('Cancelled'))
    return row(s, 'step:none', 'Cancelled', '', { is: 'step' }, 'cancelled', 'Nothing was prepared.');
  // A name people say that the plug doesn't know: "google". One market carries it, or none is taken.
  if (!said.draft)
    for (const p of said.parts) {
      const ms = p.means === null ? names.said.get(plain(p.text).replaceAll(' ', '')) : undefined;
      if (ms && new Set(ms.map((m) => m.base)).size === 1) {
        line = line.replace(p.text, ms[0]!.base);
        said = readLine(line);
        break;
      }
    }
  // "Buy me some bitcoin" on the desk: how much is all that is missing, so it asks. Elsewhere the form asks.
  const asksMuch = !s.host.owns && said.problems.some((p) => p.field === 'size');
  if (
    !said.draft &&
    !said.parts.some((p) => p.means) &&
    !said.next.length &&
    !(spoken && said.problems.length) &&
    !asksMuch &&
    // "Can I afford this?" has no form that asks which trade.
    !(ownWords?.ask && asksAfford(text)) &&
    !said.problems.some((p) => p.words.startsWith('You have no '))
  )
    return null;
  const d = said.draft,
    id = d && 'market' in d ? d.market : undefined,
    m = id ? names.by.get(id) : undefined;
  let from: Line['from'] = 'typed',
    fixed: string | null = null;
  if (m) {
    const calls = new Set(callsOf(m)),
      tokens = said.parts.map((p) => ({ p, k: plain(p.text).replaceAll(' ', '') }));
    if (!tokens.some((t) => calls.has(t.k))) {
      const slip = tokens.find((t) => t.p.means !== null && (t.p.means === m.name || t.p.means === m.base));
      from = slip ? 'slip' : id === s.here ? 'here' : list(s.plug.positions).length > 1 ? 'typed' : 'only';
      if (slip) fixed = line.replace(slip.p.text, m.base.toLowerCase());
    }
  }
  const stop = said.problems.find((p) => p.weight === 'stops')?.words ?? null;
  // "sign out", "get me my file": the first word means nothing in a trade, and no market and no number is named.
  if (stop && from === 'typed' && !m && !word && said.parts[0]?.means === null && !/\d/.test(line)) return null;
  const w = d ? describe(d, names.by, (x) => label(x, names.by)) : { title: inTheirWords(text.trim()), note: '' };
  // Only the reader knows which percentage sized the trade. A second one can be the stop or the target.
  const basis =
    d?.do === 'open' && m?.kind === 'perp' && !stop
      ? said.parts.find(({ means }) => means?.startsWith('Order value · ') || means?.startsWith('Risk · '))?.means
      : null;
  const built = row(
    s,
    'line',
    w.title,
    basis ? basis + ' · ' + w.note : w.note,
    { is: 'line', line, said, from, fixed, word, missing: null },
    `line|${meaning(d)}`,
    d && !stop ? null : (stop ?? 'Go on typing.'),
  );
  // Teen/ten sound-alike ("or $15?") for single-reading spoken trades ONLY (never for typed text, never blocking).
  if (spoken && !alts.length && d && !stop) {
    const alt = soundAlikeFor(line, d, readLine, names.by);
    if (alt) return { ...built, soundAlike: alt };
  }
  return built;
}

// ---------------------------------------------------------------- the rows for a text

const TITLES = {
  word: 'Your words',
  answer: 'Answer',
  line: 'Trade',
  said: 'Your desk',
  more: 'Go on with',
  now: 'Look at this first',
  here: 'In front of you',
  yours: 'Yours',
  often: 'Lately',
  markets: 'Markets',
  do: 'Do',
  go: 'Go to',
  scans: 'Your scans',
  help: 'Help',
  past: 'Past trades',
} as const;
type Part = keyof typeof TITLES;
const MOST: Record<Part, number> = {
  word: 5,
  answer: 2,
  line: 1,
  said: 1,
  more: 4,
  now: 3,
  here: 2,
  yours: 6,
  often: 5,
  markets: 8,
  do: 8,
  go: 7,
  scans: 8,
  help: 3,
  past: 4,
};
const ORDER: readonly Part[] = [
  'word',
  'answer',
  'line',
  'said',
  'more',
  'now',
  'here',
  'yours',
  'often',
  'markets',
  'do',
  'go',
  'scans',
  'past',
  'help',
];
/** Under everything that the words find otherwise. */
const UNDER = 6;
interface Hit {
  part: Part;
  row: Row;
  tier: Tier | -2 | -1 | typeof UNDER;
  weight: number;
}

/** Outside the desk a number in a sentence is read as in every field: "sell 0,125 sol" is an eighth of one, never 125. The desk reads its own way. */
const reads = (s: Seen, text: string): string => (s.host.owns ? numbersIn(text) : text);
/**
 * A product that can't show another account itself opens the page that can, beside it. The address stays behind the #, which no server sees.
 */
const seeAccount = (s: Seen, address: string): Do => {
  const { plug } = s;
  if (!plug.look && plug.copy && val(plug.who.read())?.as === 'visitor') return seeHere(s, plug.copy, address);
  return plug.look
    ? { to: 'look', address }
    : { to: 'go', run: () => void window.open(`/walk-away#${address}`, '_blank', 'noopener,noreferrer') };
};
/** Read for somebody without an account, who stays where they are: the desk itself becomes that account, and so does Home. */
const seeHere = (s: Seen, copy: NonNullable<Plug['copy']>, address: string): Do =>
  readFor(copy, address, room(s, s.host.owns ? 'home' : 'desk'));
/** "Can I sleep?" for an account that isn't here. That page reads the address in this browser, and none of our servers hears it. */
const anyAccount = (s: Seen): Row =>
  step(s, 'sleep', 'Can I sleep? For any Hyperliquid address', 'paste it, read only', {
    to: 'go',
    run: () => void window.open('/walk-away', '_blank', 'noopener,noreferrer'),
  });
const USE = 'step:use ';
/** Every trade that is over, the newest first. `plug.trades` lacks one that was open for more than a week, so the last one is never told from it while the whole list is still on its way. */
const endedOnes = (plug: Plug, last = false): readonly Trade[] => {
  const all = plug.money?.trades;
  return (all && val(all.read())) ?? (all && last ? NONE : list(plug.trades));
};
/** The trades of a typed address as play money. Without an account there is nothing to copy them into, so they are only read. */
function useRow(s: Seen, copy: NonNullable<Plug['copy']>, address: string): Row {
  if (val(s.plug.who.read())?.as === 'visitor')
    return step(
      s,
      `use ${address}`,
      'See this account',
      `${address.slice(0, 6)}…${address.slice(-4)}, read only`,
      seeHere(s, copy, address),
    );
  const { asks, go, means } = lineOf(copy, val(copy.now.read()), address, s.host.owns);
  return asks
    ? { ...step(s, `use ${address}`, 'Copy it in place of your account', asks, go), means }
    : step(s, `use ${address}`, 'Copy its trades into your account', KEEPS, go);
}
function readHere(s: Seen, line: string, alternatives: readonly string[] = []): Said {
  const how = alternatives.length ? { ...(s.host.owns ? { owns: true } : {}), alternatives } : s.host.owns ? { owns: true } : undefined;
  const said = how ? s.plug.say(line, s.here, how) : s.plug.say(line, s.here);
  return s.host.terms?.(said) ?? said;
}
/** Human-readable choice label for a competing ASR transcript: "Long BTC, $50 · stop 3%" or "Send $50 to Alex". */
function formatChoice(s: Seen, names: Shelf, raw: string, typed: Row | null): { title: string; note: string } {
  if (typed && !typed.off) return { title: dollars(typed.title), note: dollars(typed.note) };
  const said = readHere(s, raw);
  if (said.draft && !said.problems.some((p) => p.weight === 'stops')) {
    const w = describe(said.draft, names.by, (x) => label(x, names.by));
    const title = dollars(w.title);
    const pctStop =
      /(?:\b(?:stop(?:\s*loss)?|sl|stopp)\s+(?:at\s+)?|if\s+it\s+(?:drops?|falls?|rises?)\s+)(\d+(?:\.\d+)?)\s*(?:%|(?:percent|prozent)\b)|\b(\d+(?:\.\d+)?)\s*(?:%|(?:percent|prozent)\b)\s+(?:stop(?:\s*loss)?|sl|stopp)\b/i.exec(
        raw,
      );
    const pct = pctStop?.[1] ?? pctStop?.[2];
    if (pct && said.draft.do === 'open' && said.draft.stop !== 'none') {
      return { title: `${title} · stop ${pct}%`, note: '' };
    }
    const detail = dollars(w.note)
      .replace(/^at market\s*·\s*/i, '')
      .trim();
    return { title: detail && detail !== 'at market' ? `${title} · ${detail}` : title, note: '' };
  }
  return { title: raw.trim(), note: named(raw, names) };
}

/** "What if everything falls 10%", asked by somebody who is signed in nowhere and looks at no account: there is nothing to read, so nothing waits for it. */
function nothingYet(s: Seen, text: string): Row | null {
  if (!WHAT_IF.test(text.trim()) || val(s.plug.who.read())?.as !== 'visitor' || borrowedNow(s.plug)) return null;
  // With something to do then it is no question but an order that waits, and that needs an account.
  if (s.plug.waits?.look(text, s.here)?.act) return null;
  return {
    id: 'question',
    title: `You have no trades here yet. ${PUBLIC_ACCOUNT} on Home, or sign in.`,
    note: '',
    word: null,
    thing: { is: 'step' },
    off: null,
    means: 'question|nothing yet',
    acts: [{ id: 'in', title: 'Sign in', do: room(s, 'door') }],
  };
}

const MY_TRADES =
  /^(?:(?:please|bitte) )?(?:(?:can you )?(?:show|see|open|view|use|get|give|list)(?: me)? |(?:zeige?|offne|nutze)(?: mir)? )?(?:all )?(?:my|meine?|own|eigenen?)(?: (?:own|open|current|eigenen|offenen|aktuellen))* (?:trades?|positions?|positionen)$/;
/**
 * Their own wallet says which address is theirs, after their press and their yes in it, and signs nothing. Then it is an address like a pasted one. After a
 * no they stand in the field for one.
 */
const fromWallet = (s: Seen, one: OwnWallet, own: () => void): Do => ({
  to: 'work',
  words: `Say yes in ${one.name}. It only gives your address.`,
  run: async () => {
    const address = await one.address();
    // They may have signed in meanwhile, and there an address that is read becomes a copy in their account.
    if (val(s.plug.who.read())?.as !== 'visitor')
      return { to: 'told', words: 'You are signed in now. Type “my trades” again.', good: false };
    return address ? seeAccount(s, address) : { to: 'go', run: own };
  },
});
/**
 * "Show my trades". Whoever has no account here has them at a public address: their wallet gives it, or it leads to the field for one. Beside somebody else's account it
 * leads back to their own. On the desk of a person they are the list itself. Null: these are other words, or the product answers them (Home).
 */
function ownTrades(s: Seen, names: Shelf, text: string): Group | null {
  const said = plain(text);
  if (!MY_TRADES.test(said)) return null;
  const { host, plug } = s,
    who = val(plug.who.read());
  // With an account here "use my trades" is a command of its own: a copy from a public address.
  if (who?.as !== 'visitor' && /\b(?:use|nutze)\b/.test(said)) return null;
  const answer = (title: string, means: string, acts: readonly Act[]): Group => ({
    title: 'Answer',
    rows: [{ id: 'question', title, note: '', word: null, thing: { is: 'step' }, off: null, means: `question|${means}`, acts }],
  });
  if (who?.as === 'visitor') {
    const signIn: Act = { id: 'in', title: 'Sign in', do: room(s, 'door') },
      { own } = host,
      wallets = plug.ownWallets?.() ?? [];
    if (!own) return answer('Sign in to see your trades.', 'own trades', [signIn]);
    const [first, ...more] = wallets,
      paste: Act = { id: 'own', title: 'Paste your address', do: { to: 'go', run: own } };
    if (!first) return answer('Your trades open from your public address. You need no account.', 'own trades', [paste, signIn]);
    const now = answer('Your trades open from your public address. Nothing to sign.', `own trades|${first.name}`, [
      { id: 'wallet', title: `Ask ${first.name}`, do: fromWallet(s, first, own) },
      paste,
      signIn,
    ]);
    const others = more.map((one, i) =>
      step(s, `wallet ${i} ${one.name}`, `Ask ${one.name} for your address`, 'nothing to sign', fromWallet(s, one, own)),
    );
    return { ...now, rows: [...now.rows, ...others] };
  }
  if (borrowedNow(plug))
    return answer('You are looking at somebody else’s account.', 'back to own', [
      { id: 'mine', title: 'Back to your own account', do: { to: 'look', address: null } },
    ]);
  const open = val(plug.positions.read());
  if (host.owns || !who || !open) return null;
  return open.length
    ? { title: open.length === 1 ? 'Your open trade' : 'Your open trades', rows: open.map((p) => positionRow(s, p, names.by)) }
    : answer(noTrade(plug), 'no trades', [{ id: 'past', title: 'See what happened', do: room(s, 'activity') }]);
}

/** That none is open is said of the account alone while an idea holds one, or while nobody can say whether it does. */
function noTrade(plug: Plug): string {
  const also = alsoNow(plug.also?.read());
  return holdsNone(also)
    ? 'You have no open trade.'
    : ['You have no open trade of your own.', ...heldWords(also), ...doubtsOf(also)]
        .filter((one, at, all) => all.indexOf(one) === at)
        .join(' ');
}

/** "scan btc", "open my scan long eth": who says the word means a scan, whatever else its name could be read as. */
const SCAN = /^(?:(?:please|open|show|run|see|find|start|me|my|the)\s+)*scans?\s+(?=\S)/i;
/** "my scans": every one of them. */
const SCANS = /^(?:(?:please|all|open|show|see|list|me|my|the|saved)\s+)*scans$/i;
/** The scans a person saved, by the letters of their names. */
function scansCalled(s: Seen, text: string, atMost: Tier): Hit[] {
  const q = typedOf(text);
  return s
    .places()
    .flatMap((p): Hit[] => {
      const f = p.kind === 'scan' ? fits(q, namedOnce(p.title)) : null;
      return f === null || f > atMost || (p.exactScan && f !== EXACT)
        ? []
        : [{ part: 'scans', row: placeRow(s, p), tier: f, weight: s.mine.points(`place:${p.id}`) }];
    })
    .sort((a, b) => a.tier - b.tier || b.weight - a.weight);
}
/** What is named by these very words stands first. What they could also be stays under it, but no sentence read as a trade or answered as a question. */
function namedFirst(s: Seen, place: Place, title: string, rest: readonly Group[]): readonly Group[] {
  const first = { ...placeRow(s, place), named: true as const },
    also = new Set<string>([TITLES.now, TITLES.yours, TITLES.do, TITLES.go, TITLES.scans, TITLES.help]);
  return [
    { title, rows: [first] },
    ...rest.flatMap((g): Group[] => {
      const rows = also.has(g.title) ? g.rows.filter((r) => r.id !== first.id && !r.typed) : [];
      return rows.length ? [{ title: g.title, rows }] : [];
    }),
  ];
}
export function find(s: Seen, typed: string): readonly Group[] {
  const words = meantBy(s.plug, typed, s.host.here());
  const found = findAll(s, words),
    id = manualTitled(words),
    page = id === null ? undefined : s.places().find((p) => p.id === id);
  // The whole title of a page opens it: "What is your money doing?" is no question about a result. A room of that very name stays first. A line is called what was typed, and names nothing.
  return !page ||
    found.some((g) => g.rows.some((r) => r.thing.is === 'place' && r.id !== `place:${id}` && wholly(r.title) === wholly(words)))
    ? deedNamed(s, words, found)
    : namedFirst(s, page, TITLES.help, found);
}
/** What the app itself calls something that can be done. What a person named (a key, a list) can also be a question. */
const DEED = /^(?:do|set|rule):/;
/** The whole name of a row is that row: "Who may act for you" is no question, though it begins like one. */
function deedNamed(s: Seen, words: string, found: readonly Group[]): readonly Group[] {
  const [group, ...rest] = found,
    first = group?.rows[0];
  if (!group || !first || !DEED.test(first.id) || wholly(first.title) !== wholly(words)) return found;
  // Home and the phone have no window for one more question, so they don't show such a row, and their answer stays.
  if (s.host.owns && (first.do ?? first.acts?.[0]?.do)?.to === 'ask') return found;
  return [{ ...group, rows: [{ ...first, named: true }, ...group.rows.slice(1)] }, ...rest];
}
function findAll(s: Seen, words: string): readonly Group[] {
  // Somebody tells us something: no word of it may become an order.
  const felt = feltRow(s, words);
  if (felt) return [{ title: 'To us', rows: [felt] }];
  // A whole morning in one sentence: none of its parts is done from the list.
  const morning = morningRow(s, words);
  if (morning) return [{ title: 'Do', rows: [morning] }];
  const dates = dateRows(s, words);
  if (dates) return [{ title: TITLES.answer, rows: dates }];
  // What isn't here is said plainly, before a reader makes another order out of half of the words.
  if (lacking(s, words)) return closeBy(s, words);
  // A bill to keep in mind is no payment, and no question about what was paid.
  const bill = billRow(s, words) ?? potRow(s, words);
  if (bill) return [{ title: TITLES.go, rows: [bill] }];
  const text = words.trim(),
    asked = text.replace(SCAN, ''),
    meant = asked === text ? [] : scansCalled(s, asked, NEAR);
  if (meant.length) return [{ title: TITLES.scans, rows: meant.map((h) => h.row) }];
  const every = SCANS.test(text) ? s.places().filter((p) => p.kind === 'scan' && !p.exactScan) : [];
  if (every.length) return [{ title: TITLES.scans, rows: every.map((p) => placeRow(s, p)) }];
  const found = search(s, words),
    there = new Set(found.flatMap((g) => g.rows.map((r) => r.id))),
    // A name can also be a question or several markets, which have the list to themselves. Typed whole, the scan stands there too.
    left = scansCalled(s, text, EXACT).filter((h) => !there.has(h.row.id)),
    // "How do I close my trade" shows the closing itself, and with nothing to close that alone would teach nobody how.
    // "How do I borrow" opens the room, and its page says how.
    how = asksHow(text) || asksToDo(text) ? `manual-${pageHow(text)?.id}` : null,
    page = how && !there.has(`place:${how}`) ? s.places().find((p) => p.id === how) : undefined;
  return [
    ...found,
    ...(left.length ? [{ title: TITLES.scans, rows: left.map((h) => h.row) }] : []),
    ...(page ? [{ title: TITLES.help, rows: [placeRow(s, page)] }] : []),
  ];
}
function search(s: Seen, words: string): readonly Group[] {
  const said = wholly(words),
    place = wholePlace(s, said);
  if (!place) {
    const missing = unavailableKept(s.plug, said);
    return missing ? [{ title: 'Answer', rows: [missing] }] : searchAll(s, words);
  }
  return namedFirst(s, place, TITLES.go, searchAll(s, words));
}
const NO_ANSWER = /^(?:I don’t understand that question|Diese Frage verstehe ich nicht)/,
  /** The reader stopped at a word, or at the whole sentence, and has no way on of its own. */
  NOT_READ = /^(?:I don’t know “|No market here is called “|I didn’t understand all|I only understood )/;
/** The two or three lines it may have been, under the question which. Nothing of them is chosen. */
export function meantRows(s: Seen, names: Shelf, typed: string): readonly Group[] | null {
  const near = didYouMean(s, names, typed);
  return near === null
    ? null
    : [
        {
          title: near.ask,
          says: true,
          rows: near.lines.map(([line, note]) =>
            row(s, `more:${line}`, inTheirWords(line.trim()), note, { is: 'more', line, ask: near.ask }),
          ),
        },
      ];
}
/** A number that can't be read, or that can be two amounts. Nothing else is offered for such words. */
const check = (s: Seen, why: string): readonly Group[] => [
  { title: 'Check', rows: [row(s, 'step:none', 'Check the number', '', { is: 'step' }, 'bad-number', why)] },
];
/** "Help": the ways to it, and under Enter none that signs them out everywhere. */
const HELP = /^(?:help(?: me)?|i need help)$/,
  HELPS = ['place:around', 'place:manual-find', 'place:keys', 'do:letters', 'do:write', 'do:broken'];
function helpRows(s: Seen, names: Shelf): Row[] {
  const all = [...s.places().map((p) => placeRow(s, p)), placeRow(s, AROUND), ...deeds(s, names).map((x) => x.row)];
  return HELPS.flatMap((id) => all.find((r) => r.id === id && !r.off) ?? []);
}
/** Nobody here knows the landlord: what is known is the bill. */
const PAYS_BILL = /^(?:please )?pay (?:my |the |a |this )?(?:rent|(?:[a-z]+ )?bills?)$/;
function searchAll(s: Seen, words: string): readonly Group[] {
  const raw = inOurWords(ownMoney(words)),
    text = reads(s, raw),
    names = marketsOf(s.plug),
    q = typedOf(text),
    hits: Hit[] = [];
  if (HELP.test(plain(raw))) return [{ title: TITLES.help, rows: helpRows(s, names) }];
  const bills = PAYS_BILL.test(plain(raw)) ? meantRows(s, names, raw) : null;
  if (bills) return bills;
  // "What is a stop loss" is about the word, and nothing of their own answers it.
  const word = (term(raw) ?? pageAsked(raw)) && typedRow(s, names, text);
  if (word) return [{ title: 'Answer', rows: [word] }];
  const mine = ownTrades(s, names, text);
  if (mine) return [mine];
  // Activity answers it beside the list. No row stands there, so nothing in the sentence can become an order.
  if (dealAsked(names, raw)) return [];
  // The account itself answers these, beside the list as well. Of an account they only look at it knows neither.
  if (
    (asksWhatLeaves(raw) || asksPastWithdrawal(raw) || asksLeverage(raw)) &&
    val(s.plug.who.read())?.as === 'person' &&
    !borrowedNow(s.plug)
  )
    return [];
  const question = accountQuestion(s, names, raw);
  // Said aloud there is one answer, and nothing beside it to press.
  const any =
    questionOf(raw)?.intent === 'sleep' && !s.spoken?.() && (soundsLikeQuestion(raw) || !ENDS_ONE.test(raw)) ? [anyAccount(s)] : [];
  // A question nobody here can answer stays one: what stands nearest is offered to pick, and is never taken for them.
  if (question && NO_ANSWER.test(question.title)) {
    const near = meantRows(s, names, words);
    if (near) return near;
  }
  if (question) return [{ title: 'Answer', rows: [question, ...any] }];
  const pay = s.host.pay?.(words);
  if (pay) return [{ title: TITLES.go, rows: [placeRow(s, pay)] }];
  // A whole question about taxes finds what "tax file" finds: the desk has no page for it, only the file of each year.
  if (s.plug.money?.years && soundsLikeQuestion(raw) && asksTaxes(raw))
    return searchAll(s, `tax file ${/\b20\d\d\b/.exec(raw)?.[0] ?? ''}`.trim());
  const first = nothingYet(s, text);
  if (first) return [{ title: 'Answer', rows: [first] }];
  // Whoever has no account here gets one line for it: the account opens where they are.
  if (ADDRESS.test(text.trim()) && s.plug.copy && !s.plug.look && val(s.plug.who.read())?.as === 'visitor')
    return [{ title: 'Account', rows: [useRow(s, s.plug.copy, text.trim())] }];
  const many = several(s, names, raw);
  if (many && 'markets' in many) {
    const at = s.host.beside?.(many.markets);
    return [
      ...(at ? [{ title: TITLES.said, rows: [besideRow(s, at, many.markets)] }] : []),
      { title: TITLES.markets, rows: many.markets.map((m) => ({ ...marketRow(s, m, names.by), named: true as const })) },
    ];
  }
  if (ADDRESS.test(text.trim()))
    return [
      {
        title: 'Account',
        rows: [
          row(
            s,
            'look',
            'See this account',
            `${text.trim().slice(0, 6)}…${text.trim().slice(-4)}, read only`,
            { is: 'look', address: text.trim() },
            `look|${text.trim()}`,
          ),
          ...(s.plug.copy ? [useRow(s, s.plug.copy, text.trim())] : []),
          // What the screen itself makes of an address, such as the results of its trades.
          ...[s.host.says?.(text) ?? []].flat().map((p) => placeRow(s, p)),
        ],
      },
    ];
  const used = s.plug.copy && usedIn(text);
  if (s.plug.copy && used) return [{ title: 'Account', rows: [useRow(s, s.plug.copy, used)] }];
  const unclear = unclearDollars(raw);
  if (unclear || badNumberIn(s.host.owns ? text : numbersIn(text))) {
    return check(s, unclear ?? 'Use a decimal number with at most 18 places after the point.');
  }
  if (!q.all) return text.trim() ? [] : start(s, names);
  const typed = text.trim().toLowerCase();
  // A row is only made when it fits: hundreds of past trades are asked on every key.
  const wanted = (id: string): boolean => !!s.mine.wordFor(id)?.startsWith(typed);
  const hit = (part: Part, r: Row, tier: Tier | null, weight = 0): void => {
    const own = r.word === typed;
    if (tier === null && !own && !(r.word && r.word.startsWith(typed))) return;
    // Its own word first, then the exact name, then what this text led to before.
    hits.push({
      part,
      row: r,
      tier: own ? -2 : tier === EXACT ? -1 : s.mine.learned(r.id, typed) ? 0 : (tier ?? 1),
      weight: s.mine.points(r.id) * 1e15 + weight,
    });
  };
  if (s.plug.copy && s.host.owns && typed === USING.trim())
    hits.push({
      part: 'do',
      row: step(s, 'use', 'Paste the account’s public address here', KEEPS, { to: 'line', text: USING }),
      tier: -2,
      weight: 0,
    });
  const alts = s.alternatives?.() ?? [];
  // What somebody wants to have is a purchase, and no question what it is worth.
  const typedDirect = wants(names, text) === text ? typedRow(s, names, expand(s, text)) : null;
  const uniqueAlts =
    alts.length > 1 ? [...new Set([text.trim(), ...alts.map((a) => reads(s, inOurWords(ownMoney(a))).trim())].filter(Boolean))] : [];
  // Competing ASR transcripts for payments/transfers/alerts (e.g. "send 50 to Alex" vs "send 15 to Alex") must never silently pick the first reading.
  let typedConflict: { question: string; choices: readonly { line: string; title: string; note: string }[] } | null = null;
  if (uniqueAlts.length > 1) {
    const evaluated = uniqueAlts.map((alt) => {
      const tRow = alt === text.trim() ? typedDirect : typedRow(s, names, expand(s, alt));
      return { alt, tRow };
    });
    const anyTyped = evaluated.some((e) => e.tRow !== null);
    if (anyTyped) {
      const first = evaluated.find((e) => e.tRow !== null)!.tRow!;
      const allAgree = evaluated.every((e) => e.tRow && !e.tRow.off && !first.off && e.tRow.means === first.means);
      if (!allAgree) {
        const amounts = evaluated.map((e) => (e.tRow ? (dollars(e.tRow.title).match(/\$[\d,]+(?:\.\d+)?/)?.[0] ?? null) : null));
        const question =
          amounts.length === 2 && amounts[0] && amounts[1] && amounts[0] !== amounts[1]
            ? `${amounts[0]} or ${amounts[1]}?`
            : 'Which one did you mean?';
        typedConflict = {
          question,
          choices: evaluated.map(({ alt, tRow }) => ({ line: alt, ...formatChoice(s, names, alt, tRow) })),
        };
      }
    }
  }
  // If `typedRow` refused the sentence (e.g. conditional-rule parser misreading a spoken stop clause
  // like "get me out if it drops three percent"), let `lineRow` (`plug.say`) try: when `plug.say`
  // produces a valid trade draft or spoken disambiguation choices, prefer it over the failed rule.
  const fallbackLine =
    !typedConflict && typedDirect?.off && typedDirect.id !== 'money' && typedDirect.id !== STOP_ENTRY ? lineRow(s, text, names) : null;
  const lineWins = Boolean(
    fallbackLine &&
    fallbackLine.thing.is === 'line' &&
    ((!fallbackLine.off && fallbackLine.thing.said.draft) || (s.spoken?.() && fallbackLine.thing.said.next.length > 0)),
  );
  const typedNow = typedConflict || lineWins ? null : typedDirect,
    rawLine = typedConflict ? null : lineWins ? fallbackLine : typedNow ? null : lineRow(s, text, names),
    /** What is asked of a sale of theirs stays: no order and no button that shares its words stands in its place. */ sale =
      ownSale(text, (w) => !!(names.calls.get(w) ?? names.said.get(w))?.length) !== null || ownThing(text) !== null,
    matchedOrderRef = rawLine?.off && !sale ? list(s.plug.orders).some((o) => orderRefFit(typed, o) !== null) : false,
    line = matchedOrderRef ? null : rawLine;
  if (line?.id === 'step:none') return [{ title: 'Trade', rows: [line] }];
  if (line?.off && line.thing.is === 'line' && !line.thing.said.next.length && NOT_READ.test(line.off)) {
    const near = meantRows(s, names, words);
    if (near) return [{ ...near[0]!, title: near[0]!.title }];
  }
  // No word beside the number says dollars, so only who read the whole sentence can tell: "risk 1.000", "withdraw 1.000 for the rent".
  const which = [line?.off, typedNow?.off].find((off) => asksWhichDollars(off));
  if (which) return check(s, which);
  // Spoken disambiguation: show ONLY the question heading (e.g. "$50 or $15?") and its human-readable answers,
  // with NO duplicate disabled line row and NO unrelated search noise.
  let spokenAsk: string | null = null;
  if (typedConflict) {
    spokenAsk = typedConflict.question;
    return [
      {
        title: typedConflict.question,
        rows: typedConflict.choices.map((c) =>
          row(s, `more:${c.line}`, c.title, c.note, { is: 'more', line: c.line, ask: typedConflict!.question }),
        ),
      },
    ];
  }
  const offers = deeds(s, names);
  // Somebody who isn't signed in has no trades that could be read in a moment, no day whose loss a limit could count,
  // and nothing an alert or a waiting order could be kept with: there is one step to take.
  const signIn =
    (typedNow?.id === 'limit' ||
      typedNow?.id === 'alert' ||
      typedNow?.id === 'wait' ||
      (line?.off && /can’t be read right now/.test(line.off))) &&
    val(s.plug.who.read())?.as === 'visitor'
      ? offers.find((x) => x.row.id === 'do:in')?.row
      : undefined;
  if (typedNow && !signIn) {
    const typedWithAlt =
      s.spoken?.() && !alts.length && !typedNow.off
        ? (() => {
            const alt = soundAlikeForTyped(text, typedNow, (l) => typedRow(s, names, expand(s, l)));
            return alt ? { ...typedNow, soundAlike: alt } : typedNow;
          })()
        : typedNow;
    hits.push({ part: 'answer', row: typedWithAlt, tier: -2, weight: 1 });
    const too = typedToo(s, names, expand(s, text), typedNow);
    if (too) hits.push({ part: 'answer', row: too, tier: -2, weight: 0 });
  }
  for (const next of (signIn ? null : typedNow?.next) ?? [])
    if (next.trim().toLowerCase() !== typed)
      hits.push({
        part: 'more',
        row: row(s, `more:${next}`, inTheirWords(next.trim()), typedNow?.id === 'limit' ? (typedRow(s, names, next)?.note ?? '') : '', {
          is: 'more',
          line: next,
        }),
        tier: -2,
        weight: 0,
      });
  if (signIn) {
    // Beside an account they only look at, the same step brings it along: whoever makes an account has a copy of it by itself.
    const note = borrowedNow(s.plug)?.borrowed ? COMES_ALONG : 'This needs your account.';
    hits.push({ part: 'line', row: { ...signIn, note }, tier: -2, weight: 0 });
  } else if (line) {
    const t = line.thing as Line;
    const isAltConflict = Boolean(line.off && alts.length > 1 && t.said.next.length >= 2);
    if (isAltConflict) {
      spokenAsk = line.off!;
      return [
        {
          title: spokenAsk,
          rows: t.said.next.map((next) => {
            const labelInfo = formatChoice(s, names, next, null);
            return row(s, `more:${next}`, labelInfo.title, labelInfo.note, { is: 'more', line: next, ask: spokenAsk! });
          }),
        },
      ];
    }
    hits.push({ part: 'line', row: line, tier: -2, weight: 0 });
    for (const next of t.said.next)
      if (next.trim().toLowerCase() !== typed)
        hits.push({
          part: 'more',
          row: row(s, `more:${next}`, inTheirWords(next.trim()), named(next, names), { is: 'more', line: next }),
          tier: -2,
          weight: 0,
        });
  }
  const said = line?.thing.is === 'line' && (line.thing.said.draft || sale) ? null : saidRow(s, text);
  if (said) {
    // The desk understood every word, so a line that found no trade in them has nothing to add.
    for (let i = hits.length - 1; i >= 0; i--) if (hits[i]!.part === 'line' || hits[i]!.part === 'more') hits.splice(i, 1);
    hits.push({ part: 'said', row: said, tier: -2, weight: 0 });
  }
  // The market a trade is about, and what the person already has in it.
  const about = line ? marketIn(line.thing as Line, names) : null;
  const what = (id: MarketId): Names | undefined => index(names).get(id);
  const at = new Map<MarketId, Tier>();
  for (const { market: m, names: n } of names.list) {
    const f = fits(q, n);
    if (f !== null) at.set(m.id, f);
  }
  // Where the letters fit a name, a name that only nearly fits is noise.
  if ([...at.values()].some((f) => f <= WORDS)) for (const [id, f] of at) if (f > INSIDE) at.delete(id);
  // What the app itself calls a thing, and what it is: "nvidia", "the ai chip company".
  const order = new Map<MarketId, number>(),
    /** The markets of what was named in full. */ meant = new Set<MarketId>();
  if (!typedNow && !line && typed.length > 2) {
    const other = at.size > 0,
      name = plain(typed),
      held = new Set(list(s.plug.positions).map((p) => p.market)),
      coins = new Set(list(s.plug.holdings).map((h) => h.asset));
    (s.plug.daily?.find(text, 6) ?? []).forEach((f, i) => {
      const { main, markets, own: coin } = f.asset,
        called = plain(f.asset.name ?? f.asset.symbol),
        own = called.startsWith(name);
      if (!own && other) return;
      // A name brings every market of the thing, each at least as near as it stood already. Then what they hold of it comes first, then the most traded.
      for (const id of own ? new Set([main, ...markets]) : [main]) {
        if (!names.by.has(id)) continue;
        at.set(id, own ? (Math.min(at.get(id) ?? BEGUN, called === name ? EXACT : BEGUN) as Tier) : WORDS);
        if (called === name) meant.add(id);
        const theirs = own && (held.has(id) || (id === coin && coins.has(f.asset.symbol)));
        order.set(id, Math.max(order.get(id) ?? 0, (9 - i) * 1e12 + (theirs ? 5e11 : 0) + (id === main ? 1 : 0)));
      }
    });
  }
  if (about && !at.has(about)) at.set(about, WORDS);
  for (const id of typedNow?.of ?? []) if (names.by.has(id) && !at.has(id)) at.set(id, WORDS);
  const watch = new Set(list(s.plug.watchlist));
  for (const [id, f] of at) {
    const m = names.by.get(id)!;
    hit(
      'markets',
      { ...EMPTY, id: `market:${id}`, word: s.mine.wordFor(`market:${id}`), thing: { is: 'market', market: m } },
      f,
      (s.volume.get(id) ?? 0) + (watch.has(id) ? 1e13 : 0) + (id === s.here && !meant.size ? 1e14 : 0) + (order.get(id) ?? 0),
    );
  }
  const known = new Map<string, Tier | null>();
  const extra = (id: MarketId, also: string): Tier | null => {
    const f = at.get(id),
      k = `${id}|${also}`;
    if (f !== undefined) return f;
    if (!known.has(k)) known.set(k, fits(q, { whole: [], words: [...(what(id)?.words ?? [id]), ...also.split(' ')] }));
    return known.get(k)!;
  };
  for (const p of list(s.plug.positions)) {
    const f = extra(p.market, `position positions ${p.side} my your open`);
    if (f !== null) hit('yours', positionRow(s, p, names.by), f);
  }
  for (const o of list(s.plug.orders)) {
    const byRef = orderRefFit(typed, o);
    const byWords = extra(
      o.market,
      `order orders ${orderType(o).toLowerCase()} ${o.kind} ${o.side} ${o.role ?? ''} ${o.waitsFor ? 'waiting' : ''} my your open`,
    );
    const f = byRef !== null && (byWords === null || byRef < byWords) ? byRef : byWords;
    if (f !== null) hit('yours', orderRow(s, o, names.by), f, byRef !== null ? 1 : -1);
  }
  // The best few of the past, newest first, and only those become rows.
  const asksLast = LAST.test(typed),
    past = endedOnes(s.plug, asksLast),
    newest = asksLast && past.length > 0,
    asWhole = PAST.test(typed);
  past
    .slice(0, newest ? 1 : 400)
    .flatMap((t, i) => {
      const f = newest || asWhole ? EXACT : extra(t.market, `trade trades history past closed ${t.side} ${t.ended}`);
      return f === null ? [] : [{ t, i, f }];
    })
    .sort((a, b) => a.f - b.f || a.i - b.i)
    .slice(0, MOST.past)
    .forEach((x) => hit('past', tradeRow(s, x.t, names.by), x.f, -x.i));
  const risks = dangersNow(s.plug),
    hurts = (words: string): Tier | null => fits(q, namedOnce('what can hurt me', `danger risk hurts how much could i lose ${words}`));
  if (risks) risks.forEach((d, i) => hit('now', dangerRow(s, d, names.by), hurts(d.words), -i));
  // Whoever is signed in nowhere has nothing that could be read, and hears so already.
  else if (borrowedNow(s.plug) || val(s.plug.who.read())?.as !== 'visitor')
    hit(
      'now',
      unreadRow(s, names),
      hurts(
        list(s.plug.dangers)
          .map((d) => d.words)
          .join(' '),
      ),
    );
  // A word of the person's own stands first while it is typed. Once a line begins with it, the line is what counts.
  for (const w of s.mine.kept.words)
    if ('line' in w) {
      const f = fits(q, namedOnce(w.word, 'words own my mine'));
      if (f !== null && !(line?.thing as Line | undefined)?.word)
        hits.push({ part: 'word', row: wordRow(s, w), tier: w.word.startsWith(typed) ? -2 : f, weight: 0 });
    }
  const payMe = PAYS_ME.test(wholly(words)) ? placesNamed(wholly(words)) : null;
  for (const p of s.places()) {
    if (payMe) {
      const at = payMe.indexOf(`place:${p.id}`);
      if (at >= 0) hit('go', placeRow(s, p), at ? WORDS : EXACT, -at);
      continue;
    }
    // Its own words as somebody typed them, before ours take their place: "spread" is asked of the fees, and not of the order book alone.
    const own = p.kind === 'manual' && manualNamed(p.id, words);
    if (
      p.kind === 'manual' &&
      !own &&
      !manualFits(p.id, typed) &&
      !(alsoCalled(p.title) && (fits(q, namedOnce(alsoCalled(p.title)!)) ?? NEAR) < INSIDE)
    )
      continue;
    const f = own ? EXACT : fits(q, inBoth(p.title, `${p.also ?? ''} ${PLACES[p.kind]}`, p.called));
    // The page of all of them stands under them, and in their place while there are none.
    const all = p.id === 'activity' && (asWhole || asksLast);
    if ((f !== null && (!p.exactScan || f === EXACT)) || all || wanted(`place:${p.id}`))
      hit(p.kind === 'scan' ? 'scans' : p.kind === 'manual' ? 'help' : 'go', placeRow(s, p), all ? BEGUN : f);
  }
  // Pasting an address needs one: for the same words, a public account that is ready to look at comes first.
  for (const r of any) hits.push({ part: 'help', row: r, tier: GAPPED, weight: 0 });
  for (const x of steps(s)) hit('do', x.row, fits(q, inBoth(x.row.title, x.also)), x.row.id === 'step:look' ? -1 : 0);
  for (const x of offers)
    hit(PART[x.row.id.slice(0, x.row.id.indexOf(':'))] ?? 'do', x.row, x.about && !speaksOf(q, x.about) ? null : fits(q, x.names));
  for (const r of topics(s, text)) if (!typedNow && !line) hits.push({ part: 'help', row: r, tier: GAPPED, weight: 0 });
  // A line that only waits for a reading is understood: nothing else takes its place, or Enter would write other words than were typed.
  const waits = (line?.thing as Line | undefined)?.said.problems.some((x) => x.reading);
  if (!typedNow && (!line || (line.off && !waits && !sale))) {
    const acts = actRows(s, names, typed);
    for (const r of acts) hits.push({ part: 'do', row: r, tier: -2, weight: 0 });
    if (line && acts.some((r) => !TRADES.test(r.id)))
      for (let i = hits.length - 1; i >= 0; i--) if (hits[i]!.part === 'line' || hits[i]!.part === 'more') hits.splice(i, 1);
    const all = /^(?:(?:top|biggest|best|worst|todays?|the)\s+)*(gainers?|losers?|winners?|movers?)(?:\s+today)?$/.exec(typed)?.[1];
    if (all)
      moved(s, names, all[0] === 'l' ? -1 : all[0] === 'm' ? 0 : 1).forEach((m, i) => {
        at.set(m.id, WORDS);
        hits.push({ part: 'markets', row: marketRow(s, m, names.by), tier: -2, weight: -i });
      });
  }
  // A line that is no trade but names something else, "sign out" or "stop all agents", is that other thing.
  // Never splice out a refused negated line in favor of a fuzzy-matched action.
  const risk = line?.off && /^(risks?|dangers?)$/.test(typed),
    // "Top 10 longs" is the whole name of a scan and no trade: it names no market.
    scan = line?.off && !(line.thing as Line).word && !about && hits.some((h) => h.part === 'scans' && h.tier === -1),
    lost = scan || (!NEGATED.test(typed) && (risk || (line?.off && !(line!.thing as Line).word && !about && !/\d/.test(typed))));
  // One of our own places that can't be opened now was understood all the same: it says why itself.
  const stands = (r: Row): boolean => !r.off || r.id.startsWith('place:');
  const other = (h: Hit): boolean =>
    (risk && h.part === 'now') ||
    (h.part === 'scans' && h.tier === -1) ||
    (h.part === 'past' && (asWhole || newest)) ||
    ((h.part === 'do' || h.part === 'go') && stands(h.row) && (h.tier === -1 || h.tier === -2 || (h.tier <= WORDS && typed.includes(' '))));
  const elsewhere = !!lost && !sale && hits.some(other);
  // And what the line already does doesn't stand there a second time.
  const same = line && !line.off ? line.means.slice(line.means.indexOf('|') + 1) : null;
  for (let i = hits.length - 1; i >= 0; i--) {
    const h = hits[i]!,
      d = h.row.do;
    if (
      (elsewhere && (h.part === 'line' || h.part === 'more')) ||
      (same && h.part === 'do' && d?.to === 'review' && meaning(d.draft) === same)
    )
      hits.splice(i, 1);
  }
  // What the box itself only offered to take back may never have been sent: then there is nothing to undo, and nobody says it has happened.
  const last = lastDid(s.plug),
    gone = last && (last.why || !last.undo) ? last : null;
  if (/^(undo|again|repeat)$/.test(typed) && !hits.some((h) => h.row.id === (typed === 'undo' ? 'step:undo' : 'step:again')))
    hits.push({
      part: 'do',
      row: row(
        s,
        'step:none',
        typed === 'undo' ? (gone ? `“${gone.words}” can’t be undone` : 'Nothing to undo') : 'Nothing to do again yet',
        '',
        { is: 'step' },
        'none',
        typed === 'undo'
          ? gone
            ? (gone.why ?? 'It has already happened at the exchange. You can do the opposite, but at the price of now.')
            : 'What you change next can be taken back here.'
          : 'What you do next can be done again here.',
      ),
      tier: -2,
      weight: 0,
    });
  // A saved word for a market that the text itself doesn't reach.
  for (const w of s.mine.kept.words)
    if ('row' in w && w.word.startsWith(typed) && !hits.some((h) => h.row.id === w.row)) {
      const r = byId(s, names, w.row);
      if (r) hit(r.id.startsWith('market:') ? 'markets' : 'go', r, null);
    }

  // Nothing of it is known as it stands: the same without the polite words in front, "go to money", "show my trades".
  if (!hits.some((h) => h.part !== 'help')) {
    const less = shorter(text);
    if (less) {
      const found = find(s, less);
      // The page of the whole words is no polite word: it comes along, above the pages of what is left of them.
      const own = hits.find((h) => h.row.id.startsWith('place:manual-') && manualNamed(h.row.id.slice('place:'.length), words))?.row,
        pages = found.find((g) => g.title === TITLES.help)?.rows ?? [];
      if (found.some((g) => g.title !== TITLES.help))
        return own
          ? [
              ...found.filter((g) => g.title !== TITLES.help),
              { title: TITLES.help, rows: [own, ...pages.filter((r) => r.id !== own.id)].slice(0, MOST.help) },
            ]
          : found;
    }
  }
  if (many && 'unknown' in many && !hits.some((h) => h.part !== 'help' && h.part !== 'markets')) {
    const why = `No market here is called “${many.unknown}”.`;
    return [{ title: 'Check', rows: [{ ...row(s, 'step:none', text.trim(), '', { is: 'step' }, `unknown|${why}`, why), named: true }] }];
  }
  // On the desk of an account that they only look at no order is read, because none can be sent. The words for one lead to where their own can be.
  if (s.plug.borrowed && !hits.some((h) => h.part !== 'help') && ORDERS.test(typed) && !soundsLikeQuestion(text)) {
    const enter = offers.find((x) => x.row.id === 'do:in')?.row,
      leave = steps(s).find((x) => x.row.id === 'step:mine')?.row;
    if (enter) hits.push({ part: 'line', row: { ...enter, note: COMES_ALONG }, tier: -2, weight: 0 });
    else if (leave) hits.push({ part: 'line', row: { ...leave, note: 'Then your own orders can be sent.' }, tier: -2, weight: 0 });
  }
  // "Again" says nothing new beside the very thing it would do again.
  const again = hits.find((h) => h.row.id === 'step:again');
  if (again && hits.some((h) => again.row.means === `again|${h.row.means}|${h.row.acts?.[0]?.id}`)) hits.splice(hits.indexOf(again), 1);
  // A page of the manual explains, so whatever does something stands above it, also one that the words fit less well: "borrow" once led to the page first.
  for (const h of hits)
    if (h.row.id.startsWith('place:manual-'))
      Object.assign(h, { tier: UNDER, weight: manualNamed(h.row.id.slice('place:'.length), words) ? 1 : -h.tier });
  const best = new Map<Part, number>();
  // A page of the manual stands under whatever else the words find, also where they are its whole name: "borrow" does something before it explains.
  for (const h of hits) best.set(h.part, Math.min(best.get(h.part) ?? 9, h.row.id.startsWith('place:manual-') ? 8 : h.tier));
  // A market that begins with these letters stands above what they led to before: one "borrow" once put eight actions above Bitcoin at every "b".
  // Only what they name exactly, and a sentence that was understood, comes before it.
  const market = best.get('markets');
  if (market !== undefined && market >= 0 && market <= BEGUN) best.set('markets', -0.5);
  const parts = ORDER.filter((p) => best.has(p)).sort((a, b) => best.get(a)! - best.get(b)! || rank(a) - rank(b));
  return parts.map((p) => ({
    title:
      p === 'answer' && typedNow!.id === 'wait'
        ? 'Waits for the market'
        : p === 'answer' && typedNow!.id !== 'answer'
          ? 'Do'
          : p === 'more' && (line?.thing as Line | undefined)?.said.problems.some((x) => x.field === 'market')
            ? 'Which one?'
            : p === 'said' && s.host.saidAs
              ? s.host.saidAs
              : TITLES[p],
    rows: hits
      .filter((h) => h.part === p)
      .sort((a, b) => a.tier - b.tier || b.weight - a.weight)
      .slice(0, p === 'more' && (asksHeld(line?.off) || asksHeld(typedNow?.off)) ? CHOICES : MOST[p])
      .map((h) => (h.row.title === '' && h.row.thing.is === 'market' ? marketRow(s, h.row.thing.market, names.by) : h.row)),
  }));
}
/** What stays of a text or a name that is compared as a whole. "Please stop everything now!" and "stop everything" are the same wish. */
const wholly = (text: string): string => {
  let t = text
    .toLowerCase()
    .replace(/[’]/g, "'")
    .replace(/[?!.,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  t = t.replace(/^(?:(?:please|can you|could you|i want to|i need to|how do i|how can i|open|go to|show me|show|where is) )+(?=\S)/, '');
  return t.replace(/(?: (?:please|now|right now|immediately|at once))+$/, '').replace(/\b(?:my|your|the) /g, '');
};
/** The place these words are the whole name of, where it may stand above everything else. */
const wholePlace = (s: Seen, said: string): Place | undefined => {
  const till = PAYS_ME.test(said) && s.places().find((p) => OWN_TILLS.includes(p.id));
  if (till) return till;
  return said
    ? s
        .places()
        .find(
          (p) =>
            p.matches?.(said) || (p.whole && [p.title, alsoCalled(p.title) ?? p.title, ...p.whole].some((name) => wholly(name) === said)),
        )
    : undefined;
};
/** The words were the whole name of the place this row leads to, or of what it does: a screen puts nothing of its own above it. */
export const leadsThere = (r: Row | undefined): boolean => r?.named === true && (r.thing.is === 'place' || DEED.test(r.id));
const POLITE =
  /^(?:please|can you|could you|i want to|i want|how do i|how can i|where is|where are|where can i|open|go to|goto|take me to|switch to|show me|show|see|find|give me|get me|look at|watch|follow|what are|what is|what's|whats|how much is|how much are|how high are|my|the|a)\s+(?=\S)/i;
/** The text without the words that only say "do this". Null: there are none. In "what's next" and "what's new" they are the question: what is left of it is nearly "New trade". */
function shorter(text: string): string | null {
  if (asksNext(text) || asksMissed(text)) return null;
  let t = text.trim();
  for (let i = 0; i < 4; i++) {
    const next = t.replace(POLITE, '');
    if (next === t) break;
    t = next;
  }
  return t !== text.trim() && t.length > 1 ? t : null;
}
/** Those that moved most today, among the hundred that are traded most: the rest moves because nobody is there. */
function moved(s: Seen, names: Shelf, way: -1 | 0 | 1): Market[] {
  const change = (id: MarketId): number => Number(dayOf(val(s.plug.quote(id).read()), s.now()).move ?? NaN);
  return [...s.volume]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 100)
    .flatMap(([id]) => {
      const m = names.by.get(id),
        c = change(id);
      return m && Number.isFinite(c) && (way === 0 || c * way > 0) ? [{ m, c }] : [];
    })
    .sort((a, b) => Math.abs(b.c) - Math.abs(a.c))
    .slice(0, MOST.markets)
    .map((x) => x.m);
}
/** Other ways to say what can be done with a market or a position. */
const ALSO: Readonly<Record<string, string>> = {
  open: 'chart show price',
  leverage: 'change isolated cross margin times',
  alert: 'alarm notify warn ping when',
  page: 'about info what learn',
  copy: 'price',
  'cancel market': 'remove delete all orders',
  add: 'more double increase',
  half: 'half off reduce',
  stop: 'stop loss sl auto-sell auto-close auto sell auto close protect change',
  target: 'take profit tp change',
  'drop stop': 'remove delete cancel no sl',
  'drop target': 'remove delete cancel no tp',
  flip: 'turn it around',
  close: 'out exit',
  'what if': 'scenario moves',
};
/** Where the reader of trades knows better what is still missing. */
const TRADES = /:(long|short|half|part|close|flip|add)$/;
/** What sells or buys, and the words that ask for it. "Take profit link", "take profit off eth" and "stop on half of link" don't, so nothing of the kind stands under them. */
const ENDS = new Set(['long', 'short', 'half', 'half entry', 'part', 'close', 'flip', 'add']),
  WAITS = /\b(?:stops?|stop ?loss|sl|auto[- ]?(?:sell|close)|protect|targets?|tp|take (?:\S+ )*profits?|alerts?|alarm)\b/,
  NEGATED =
    /^not\b|\b(?:don['’]?t|doesn['’]?t|didn['’]?t|do not|does not|did not|never|won['’]?t|wouldn['’]?t|shouldn['’]?t|can['’]?t|cannot|not to|no longer)\b/;
/** Who ends a trade, and who says that it is only a part of it. */
const CLOSES = /(?<!\p{L})(?:clos(?:e|ing)|exit|out|raus|schlie(?:ß|ss)\p{L}*)(?!\p{L})/u,
  PARTLY =
    /%|(?<!\p{L})(?:hal(?:f|ve|ves)|parts?|partly|partial(?:ly)?|portion|some|bit|little|most|rest|thirds?|quarters?|percent|h(?:ä|ae)lfte|halb\p{L}*|teil\p{L}*|etwas|bisschen|drittel|viertel|prozent)(?!\p{L})/u;
const actRow = (s: Seen, from: Row, id: string, a: Act): Row => ({
  ...step(
    s,
    `act:${id}:${a.id}`,
    a.title.includes(from.title.split(' ')[0]!) ? a.title : `${from.title}: ${a.title}`,
    '',
    a.do,
    a.off ?? null,
  ),
  id: `act:${id}:${a.id}`,
  acts: [{ id: a.id, title: a.title, do: a.do, ...(a.danger ? { danger: a.danger } : {}), ...(a.off ? { off: a.off } : {}) }],
});
/** The menu offers the next change. A press on its old button must never make the opposite change. */
function watchAction(plug: Plug, m: Market, now: readonly MarketId[]): Act {
  const remove = now.includes(m.id);
  const put = async (next: readonly MarketId[]): Promise<Refused | null> => {
    const is = await watched(m.id, Promise.resolve(plug.watchlist.set(next)));
    return is && 'refused' in is ? { ...is, words: `${m.base}: ${is.words}` } : null;
  };
  return {
    id: 'watch',
    title: remove ? 'Stop watching' : 'Watch',
    key: 'mod+shift+f',
    do: {
      to: 'stay',
      run: () => {
        const w = val(plug.watchlist.read());
        if (!w || w.includes(m.id) !== remove) return;
        return put(remove ? w.filter((x) => x !== m.id) : [...w, m.id]);
      },
      undo: {
        words: remove ? `taking ${m.base} off the watchlist` : `watching ${m.base}`,
        do: { to: 'stay', run: () => put(now) },
      },
    },
  };
}

/** The typed direction belongs to the row, even on refresh and Repeat. The answer takes the same place with a different meaning. */
function watchRow(s: Seen, names: Shelf, m: Market, add: boolean): Row {
  const id = `${add ? 'star' : 'unstar'}:${m.id}`,
    now = val(s.plug.watchlist.read());
  if (now && now.includes(m.id) !== add)
    return { ...actRow(s, marketRow(s, m, names.by), m.id, watchAction(s.plug, m, now)), id, means: id };
  const title = now ? `${label(m, names.by)} is ${add ? 'already' : 'not'} on your watchlist` : label(m, names.by),
    off = !now ? 'Your watchlist isn’t available.' : add ? 'Nothing to add.' : 'Nothing to take out.';
  return {
    ...row(s, id, title, '', { is: 'step' }, `${id}|off`, off),
    acts: [{ id: 'watch', title, off, do: { to: 'stay', run: () => {} } }],
  };
}
/** What the menu of a market and of the position in it holds. */
function menuOf(s: Seen, names: Shelf, id: MarketId): { from: Row; act: Act }[] {
  const m = names.by.get(id),
    p = list(s.plug.positions).find((x) => x.market === id),
    out: { from: Row; act: Act }[] = [];
  for (const from of [p ? positionRow(s, p, names.by) : null, m ? marketRow(s, m, names.by) : null])
    if (from)
      for (const act of actsOf(s, from))
        if (!/^(alias|unword|forget)$/.test(act.id) && !out.some((x) => x.act.id === act.id)) out.push({ from, act });
  return out;
}
/** Asked for as a whole. */
const PAST = /^(my |past |closed |last )*(trades|history|past|journal)$/;
/** The one that ended last, in English and in German. */
const LAST =
  /^(?:(?:show|see|open|find|zeige?)(?: me| mir)? )?(?:(?:my|the|mein|meinen|der|den) )?(?:last|latest|newest|most recent|letzte[rn]?|neueste[rn]?) (?:closed |geschlossene[rn]? )?trade$/;
const SMALL = new Set('to my the on of in for from a it at is and with please'.split(' '));
/** "add btc to watchlist", "star eth", "isolated sol": anything in the menu of a market, said with its name. */
function actRows(s: Seen, names: Shelf, typed: string): Row[] {
  if (NEGATED.test(typed)) return [];
  const words = plain(typed).split(' ');
  if (words.length < 2 || words.length > 8 || /\d/.test(typed)) return [];
  let id: MarketId | null = null,
    rest: string[] = [];
  for (let n = Math.min(2, words.length - 1); n > 0 && !id; n--)
    for (let i = 0; i + n <= words.length && !id; i++) {
      const k = words.slice(i, i + n).join(''),
        found = SMALL.has(k) ? undefined : (names.calls.get(k) ?? names.said.get(k));
      if (found && new Set(found.map((m) => m.base)).size === 1) {
        id = (found.find((m) => m.kind === 'perp') ?? found[0]!).id;
        rest = [...words.slice(0, i), ...words.slice(i + n)].filter((w) => !SMALL.has(w));
      }
    }
  if (!id || !rest.length) return [];
  const t = typedOf(rest.join(' '));
  const m = names.by.get(id),
    seen = val(s.plug.watchlist.read())?.includes(id);
  const onList = rest.some((w) => /^(watch|watchlist|star|favou?rites?|list|unstar)$/.test(w)),
    wants = !rest.some((w) => /^(remove|delete|unstar|stop|out|off)$/.test(w));
  if (m && onList && seen === wants) return [watchRow(s, names, m, wants)];
  const waits = WAITS.test(typed),
    // "Close btc" is all of it. The menu's "Close half" stands above "Close all of it" and fits those words too, but nobody said a part.
    first = CLOSES.test(typed) && !PARTLY.test(typed) ? 'close' : null;
  return menuOf(s, names, id)
    .filter(({ act }) => !(waits && ENDS.has(act.id)))
    .filter(
      ({ act }) =>
        (fits(
          t,
          namedOnce(
            act.title,
            `${act.id === 'watch' ? (seen ? 'remove delete unstar take out off watchlist list' : 'add put star favourite favorite watchlist list') : (ALSO[act.id] ?? '')} ${act.id}`,
          ),
        ) ?? 9) <= WORDS,
    )
    .filter(({ act }) => !(act.do.to === 'line' && act.do.text.trim().toLowerCase() === typed))
    .sort((a, b) => Number(b.act.id === first) - Number(a.act.id === first))
    .slice(0, 5)
    .map(({ from, act }) => (m && onList && act.id === 'watch' ? watchRow(s, names, m, wants) : actRow(s, from, id!, act)));
}
function saidRow(s: Seen, text: string): Row | null {
  // One word that is a coin's own name is that coin.
  const p = marketsOf(s.plug).calls.has(plain(text)) ? null : s.host.says?.(text);
  return p
    ? {
        ...row(s, 'said', p.title, p.now?.() ?? '', { is: 'place', place: p }, `said|${text.trim().toLowerCase()}`, p.off ?? null),
        word: null,
      }
    : null;
}
function besideRow(s: Seen, p: Place, markets: readonly Market[]): Row {
  const note = p.now?.() ?? '',
    means = `beside|${markets.map((m) => m.id).join()}|${note}`;
  return { ...row(s, 'beside', p.title, note, { is: 'place', place: p }, means, p.off ?? null), word: null, named: true };
}
/** Things the person made stand among what is theirs. */
const PART: Readonly<Record<string, Part>> = {
  alert: 'yours',
  hold: 'yours',
  ready: 'now',
  list: 'yours',
  move: 'yours',
  agent: 'yours',
  wish: 'now',
  waiting: 'now',
};
const EMPTY: Omit<Row, 'id' | 'thing' | 'word'> = { title: '', note: '', off: null, means: '' };
/** Where two groups fit equally well: the market before the position in it, because opening is harmless. */
const rank = (p: Part): number => (p === 'markets' ? 2.5 : ORDER.indexOf(p));
const cached = new WeakMap<Shelf, ReadonlyMap<MarketId, Names>>();
function index(names: Shelf): ReadonlyMap<MarketId, Names> {
  let x = cached.get(names);
  if (!x) cached.set(names, (x = new Map(names.list.map((e) => [e.market.id, e.names]))));
  return x;
}
/** The text with an own word written out: "scalp btc 500" as the line it stands for. */
function expand(s: Seen, text: string): string {
  const [first = '', ...more] = text.trim().split(/\s+/),
    own = s.mine.word(first);
  if (!own || !('line' in own)) return text;
  const f = fill(own, more.join(' '));
  return f.missing ? '' : f.line;
}
/** The last thing that was done, ready to be done again as it would be now. Null: there is none, or it can't be done any more. */
export function lastRow(s: Seen): Row | null {
  const l = s.mine.kept.last;
  if (!l) return null;
  const names = marketsOf(s.plug),
    at = l.here ? { ...s, here: l.here } : s,
    said = l.text && reads(s, l.text),
    r = said ? (typedRow(at, names, said) ?? lineRow(at, said, names)) : byId(s, names, l.row),
    preview = l.act === 'go' && r?.thing.is === 'place' && r.thing.place.previewOnRepeat,
    a = r && (preview || !r.off) && actsOf(s, r).find((x) => x.id === l.act);
  // An unavailable chart result can still explain what it is waiting for. Only open its preview.
  if (!r || !a || (a.off && !preview)) return null;
  return {
    id: 'step:again',
    title: preview ? `Check again: ${r.title}` : `Again: ${l.text ? r.title : `${r.title}, ${a.title.toLowerCase()}`}`,
    note: r.note,
    word: null,
    thing: { is: 'step' },
    off: null,
    means: `again|${r.means}|${a.id}`,
    do: preview ? { to: 'line', text: preview, select: r.id } : a.do,
  };
}
function marketIn(t: Line, names: Shelf): MarketId | null {
  if (t.said.draft) return 'market' in t.said.draft ? (t.said.draft.market ?? null) : null;
  const found = new Set(
    (t.missing ? t.line.split(/\s+/) : t.said.parts.filter((p) => p.means).map((p) => p.text)).flatMap(
      (x) => names.calls.get(plain(x).replaceAll(' ', '')) ?? [],
    ),
  );
  return found.size === 1 ? [...found][0]!.id : null;
}
/** The market a completed line names, when it is written as the engine's own name: "PURR coin" for PURR-USDC. */
function named(line: string, names: Shelf): string {
  for (const t of line.split(/\s+/)) {
    const m = /[-:]/.test(t) ? names.by.get(t) : undefined;
    if (m)
      return `${m.kind === 'spot' ? `${m.base} coin` : m.id.includes(':') ? label(m, names.by) : `${m.base} futures`}${m.name && m.name !== m.base ? `, ${m.name}` : ''}`;
  }
  return '';
}

/** Before a letter is typed: what is wrong, what is in front, what is theirs, what they do most. */
function start(s: Seen, names: Shelf): readonly Group[] {
  const { plug } = s,
    positions = list(plug.positions),
    used = new Set<string>(),
    out: Group[] = [],
    more = deeds(s, names),
    risks = dangersNow(plug),
    shown = (all: readonly Danger[]): readonly Danger[] => all.filter((d) => d.kind !== 'stop' || d.fix);
  const add = (part: Part, rows: readonly (Row | null)[]): void => {
    const fresh = rows.filter((r): r is Row => !!r && !used.has(r.id)).slice(0, MOST[part]);
    for (const r of fresh) used.add(r.id);
    if (fresh.length) out.push({ title: TITLES[part], rows: fresh });
  };
  const here = s.here ? names.by.get(s.here) : undefined,
    inHere = positions.find((p) => p.market === s.here),
    all = steps(s).map((x) => x.row),
    first = ['step:undo', 'step:next', 'step:mine'];
  // What nobody finds alone: a line for each, until the person has one of their own.
  const line = (text: string | undefined, note: string): Row | null =>
    text ? row(s, `more:${text}`, text, note, { is: 'more', line: text }) : null;
  const waits = plug.waits && val(plug.waits.read()),
    base = here?.kind === 'perp' && here.open ? here.base.toLowerCase() : 'btc',
    // Without an account no order can wait or go out, but a desk can be built and a trade worked out. That is what somebody new meets first, before the door.
    visitor = val(plug.who.read())?.as === 'visitor',
    desks = ['10 charts majors 15m', `${base} 1m 15m 4h with book`].filter((text) => saidRow(s, text)),
    typed = (
      visitor
        ? [
            ...desks.map((text) => line(text, 'Builds this desk')),
            desks.length ? line(`long ${base} risk $100 stop 2%`, 'Works out the size') : null,
          ]
        : [
            waits && !waits.length ? line(plug.waits!.look('if ', s.here)?.next[0], 'Waits until it happens') : null,
            s.mine.kept.words.some((w) => 'line' in w)
              ? null
              : line(`long ${base} $500 stop 1% target 2%`, `Your own word with ${keys('mod+S')}`),
          ]
    ).filter((r): r is Row => !!r),
    typeIt = (): void => void (typed.length && plug.mode !== 'watching' && out.push({ title: 'Type it', rows: typed }));
  if (visitor) typeIt();
  add('here', [here ? marketRow(s, here, names.by) : null, inHere ? positionRow(s, inHere, names.by) : null]);
  // A loss that ends at a stop is his own choice: it comes first only when it is a tenth of the account. It is always there when he asks.
  add('now', [
    ...all.filter((r) => first.includes(r.id)),
    ...more.filter((x) => x.first).map((x) => x.row),
    // A warning of before is no warning of now, and a list without one would read as an all-clear.
    ...(risks ? shown(risks).map((d) => dangerRow(s, d, names.by)) : shown(list(plug.dangers)).length ? [unreadRow(s, names)] : []),
  ]);
  if (!visitor) typeIt();
  add('yours', [...positions.map((p) => positionRow(s, p, names.by)), ...list(plug.orders).map((o) => orderRow(s, o, names.by))]);
  add('word', s.mine.kept.words.flatMap((w) => ('line' in w ? [wordRow(s, w)] : [])).reverse());
  add('often', [
    all.find((r) => r.id === 'step:again') ?? null,
    ...s.mine
      .often()
      .slice(0, 12)
      .filter((id) => /^(market|place|word|do|set|list):/.test(id))
      .map((id) => byId(s, names, id)),
  ]);
  const watch = list(plug.watchlist).flatMap((id) => names.by.get(id) ?? []),
    // Bitcoin is a future and a coin, and its row says BTC for both: one line is enough until somebody types.
    named = new Set(watch.map((m) => m.base)),
    big = [...s.volume]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12)
      .flatMap(([id]) => names.by.get(id) ?? [])
      .filter((m) => !named.has(m.base) && named.add(m.base));
  add(
    'markets',
    [...new Set([...watch, ...big])].slice(0, 9).map((m) => marketRow(s, m, names.by)),
  );
  add('do', all);
  add(
    'go',
    s
      .places()
      .filter((p) => p.kind === 'room' && !p.off)
      .map((p) => placeRow(s, p)),
  );
  return out;
}

/** One thing by its id, as it is now. */
export function byId(s: Seen, names: Shelf, id: string): Row | null {
  const cut = id.indexOf(':'),
    kind = id.slice(0, cut),
    rest = id.slice(cut + 1);
  switch (kind) {
    case 'market': {
      const m = names.by.get(rest);
      return m ? marketRow(s, m, names.by) : null;
    }
    case 'position': {
      const p = list(s.plug.positions).find((x) => x.market === rest);
      return p ? positionRow(s, p, names.by) : null;
    }
    case 'order': {
      const o = list(s.plug.orders).find((x) => x.id === rest);
      return o ? orderRow(s, o, names.by) : null;
    }
    case 'trade': {
      const t = endedOnes(s.plug).find((x) => x.id === rest);
      return t ? tradeRow(s, t, names.by) : null;
    }
    case 'danger': {
      const all = dangersNow(s.plug);
      // It isn't gone: nobody can say now.
      if (!all) return unreadRow(s, names, id);
      // The warnings themselves come with the list. Where there is none this says no more than that it was read.
      if (id === UNREAD) return row(s, UNREAD, 'Your account was read again', '', { is: 'step' }, `${UNREAD}|again`);
      const d = all.find((x) => `${x.kind}:${x.market ?? ''}` === rest);
      return d ? dangerRow(s, d, names.by) : null;
    }
    case 'place': {
      const p = s.places().find((x) => x.id === rest);
      return p ? placeRow(s, p) : null;
    }
    case 'word': {
      const w = s.mine.word(rest);
      return w && 'line' in w ? wordRow(s, w) : null;
    }
    case 'star':
    case 'unstar': {
      const m = names.by.get(rest);
      return m ? watchRow(s, names, m, kind === 'star') : null;
    }
    case 'act': {
      const at = rest.lastIndexOf(':'),
        id = rest.slice(0, at),
        x = menuOf(s, names, id).find((y) => y.act.id === rest.slice(at + 1));
      return x ? actRow(s, x.from, id, x.act) : null;
    }
    case 'step':
      return steps(s).find((x) => x.row.id === id)?.row ?? null;
    default:
      return deeds(s, names).find((x) => x.row.id === id)?.row ?? null;
  }
}
/** The same row as it is now, for a text that didn't change. Null: it is gone. */
export function again(s: Seen, r: Row, typed: string): Row | null {
  const raw = inOurWords(meantBy(s.plug, typed, s.host.here())),
    text = reads(s, raw);
  if (r.id === 'question') return accountQuestion(s, marketsOf(s.plug), raw);
  if (r.id === 'line') {
    const now = lineRow(s, text, marketsOf(s.plug)),
      less = now ? null : shorter(text);
    return less ? lineRow(s, less, marketsOf(s.plug)) : now;
  }
  if (r.id === 'said') return saidRow(s, text);
  if (r.id === 'bill') return billRow(s, typed);
  if (r.id === 'pot') return potRow(s, typed);
  if (isDate(r)) return dateRows(s, typed)?.find(({ id }) => id === r.id) ?? null;
  if (r.typed) {
    const names = marketsOf(s.plug),
      one = typedRow(s, names, expand(s, text));
    // The second of two meanings is read again as itself, and never turns into the first.
    if (one && one.id !== r.id && [STOP_ENTRY, 'wait'].includes(r.id)) return typedToo(s, names, expand(s, text), one);
    return one ?? typedRow(s, names, shorter(text) ?? '');
  }
  if (r.id === 'step:none') return r;
  if (r.thing.is === 'more' || r.thing.is === 'look' || r.id.startsWith('topic:')) return r;
  // it stands under a typed address and nowhere else, so no list has it
  if (r.id.startsWith(USE)) return s.plug.copy ? useRow(s, s.plug.copy, r.id.slice(USE.length)) : null;
  return byId(s, marketsOf(s.plug), r.id);
}

// ---------------------------------------------------------------- the actions of a row

const typable = (m: Market, by: Shelf['by']): string => {
  for (const o of by.values()) if (o !== m && o.base === m.base) return m.id;
  return m.base.toLowerCase();
};

/** First what Enter does, then ⌘↵, then ⌥↵, then the rest. What can hurt most stands last. */
export function actsOf(s: Seen, r: Row): readonly Act[] {
  const { plug, host } = s,
    names = marketsOf(plug),
    t = r.thing,
    out: Act[] = [],
    watching = plug.mode === 'watching' ? 'You are only looking at this account.' : undefined;
  const open = (id: MarketId): Do => ({ to: 'go', run: () => host.open(id) });
  const say = (m: Market | null, text: (name: string) => string): Do => ({ to: 'line', text: text(m ? typable(m, names.by) : '') });
  const act = (id: string, title: string, d: Do, more: Partial<Act> = {}): void => {
    out.push({ id, title, do: d, ...(watching && (d.to === 'review' || d.to === 'line') ? { off: watching } : {}), ...more });
  };
  const trade = (m: Market): void => {
    const shut = m.open ? {} : { off: m.closed ?? 'Closed right now.' };
    act(
      'long',
      m.kind === 'spot' ? `Buy ${m.base}…` : `Long ${m.base}…`,
      say(m, (n) => (m.kind === 'spot' ? `buy ${n} ` : `long ${n} `)),
      shut,
    );
    if (m.kind === 'perp')
      act(
        'short',
        `Short ${m.base}…`,
        say(m, (n) => `short ${n} `),
        shut,
      );
  };
  /** Into or out of one of the person's own lists. The first list is the watchlist, and has its own key. */
  const put = (m: Market): void => {
    const lists = plug.daily?.lists;
    for (const l of list(lists).slice(1, 6)) {
      const inIt = l.markets.includes(m.id);
      act(`list ${l.id}`, inIt ? `Take out of “${l.name}”` : `Put in “${l.name}”`, {
        to: 'work',
        run: async () => {
          const r = await lists!.change(l.id, inIt ? { remove: [m.id] } : { add: [m.id] });
          return 'refused' in r
            ? { to: 'told', words: r.words, good: false }
            : { to: 'told', words: `${m.base} is ${inIt ? 'out of' : 'in'} “${l.name}”.`, good: true, stays: true };
        },
      });
    }
  };
  switch (t.is) {
    case 'market': {
      act('open', `Open ${r.title}`, open(t.market.id));
      const p = list(plug.positions).find((x) => x.market === t.market.id);
      trade(t.market);
      if (p) {
        act('half', `Close half of your ${p.side}`, {
          to: 'review',
          draft: { do: 'close', market: p.market, share: '0.5', kind: 'market' },
        });
        act('close', `Close your ${p.side}`, { to: 'review', draft: { do: 'close', market: p.market, share: '1', kind: 'market' } });
      }
      act(
        'alert',
        'Set price alert…',
        say(t.market, (n) => `alert ${n} `),
        { also: 'alert notify notification tell me at a price' },
      );
      act('what if', 'What if it moves…', { to: 'line', text: `what if ${typable(t.market, names.by)} -10` });
      const watchingNow = val(plug.watchlist.read());
      if (watchingNow) out.push(watchAction(plug, t.market, watchingNow));
      put(t.market);
      if (t.market.kind === 'perp')
        act(
          'leverage',
          'Set the leverage…',
          say(t.market, (n) => `${n} leverage `),
        );
      if (list(plug.orders).some((o) => o.market === t.market.id))
        act(
          'cancel market',
          `Cancel all ${t.market.base} orders`,
          { to: 'review', draft: { do: 'cancel', orders: 'all', market: t.market.id } },
          { danger: true },
        );
      if (host.visit) act('page', 'Read about it', room(s, 'coin', undefined, t.market.id));
      act('copy', 'Copy the price', { to: 'copy', text: val(plug.quote(t.market.id).read())?.mark ?? '' }, { key: 'mod+c' });
      break;
    }
    case 'position': {
      const p = t.position,
        m = t.market,
        id = p.market;
      act('open', `Open ${m?.base ?? id}`, open(id));
      if (host.visit) act('story', 'Trade history', room(s, 'deal', undefined, id));
      act('half', 'Close half', { to: 'review', draft: { do: 'close', market: id, share: '0.5', kind: 'market' } });
      const all = coverAll(p);
      if (all && coversRest(currentPosition(plug.positions.read(), id), all))
        act('cover', `Cover all of it at its ${stopNoun(p.side)}`, { to: 'review', draft: all });
      act(
        'stop',
        `${stopAction(Boolean(p.stop), p.side)}…`,
        say(m, (n) => `${n} stop `),
      );
      act('half entry', `Close half, ${stopNoun(p.side)} to entry`, {
        to: 'review',
        draft: { do: 'close', market: id, share: '0.5', kind: 'market', stopTo: 'entry' },
      });
      act('entry', `${stopCap(p.side)} to entry`, { to: 'review', draft: { do: 'protect', market: id, stop: 'entry', target: 'keep' } });
      act(
        'target',
        p.target ? 'Move take profit…' : 'Set take profit…',
        say(m, (n) => `${n} target `),
      );
      act(
        'part',
        'Close a part…',
        say(m, (n) => `close ${n} `),
      );
      act(
        'add',
        'Add to it…',
        say(m, (n) => `${p.side} ${n} `),
      );
      act(
        'alert',
        'Set price alert…',
        say(m, (n) => `alert ${n} `),
        { also: 'alert notify notification tell me at a price' },
      );
      act('what if', 'What if it moves…', { to: 'line', text: `what if ${m ? typable(m, names.by) : id} -10` });
      act(
        'leverage',
        'Set the leverage…',
        say(m, (n) => `${n} leverage `),
      );
      act('copy', 'Copy the entry', { to: 'copy', text: p.entry }, { key: 'mod+c' });
      if (p.stop)
        act(
          'drop stop',
          `Take the ${stopNoun(p.side)} away`,
          { to: 'review', draft: { do: 'protect', market: id, stop: 'none', target: 'keep' } },
          { danger: true },
        );
      if (p.target)
        act('drop target', 'Remove take profit', { to: 'review', draft: { do: 'protect', market: id, stop: 'keep', target: 'none' } });
      act('close', 'Close all of it', { to: 'review', draft: { do: 'close', market: id, share: '1', kind: 'market' } }, { danger: true });
      act('flip', 'Reverse', { to: 'review', draft: { do: 'flip', market: id } }, { danger: true });
      break;
    }
    case 'order': {
      act('open', `Open ${t.market?.base ?? t.order.market}`, open(t.order.market));
      act('change', 'Change it…', { to: 'ask', ask: askOrder(s, t.order, t.market) }, watching ? { off: watching } : {});
      act('cancel', 'Cancel it', { to: 'review', draft: { do: 'cancel', orders: [t.order.id] } });
      act(
        'cancel market',
        `Cancel all ${t.market?.base ?? ''} orders`,
        { to: 'review', draft: { do: 'cancel', orders: 'all', market: t.order.market } },
        { danger: true },
      );
      break;
    }
    case 'trade':
      if (host.visit) act('story', 'Trade history', room(s, 'deal', t.trade.id, t.trade.market));
      act('open', `Open ${t.market?.base ?? t.trade.market}`, open(t.trade.market));
      if (t.market)
        act(
          'again',
          `Trade it again…`,
          say(t.market, (n) => `${t.trade.side} ${n} `),
        );
      act('copy', 'Copy the result', { to: 'copy', text: t.trade.result }, { key: 'mod+c' });
      break;
    case 'danger':
      if (t.danger.fix && canOfferFix(plug.positions.read(), t.danger.fix)) act('fix', 'Fix it', { to: 'review', draft: t.danger.fix });
      if (t.danger.market) act('open', `Open ${t.market?.base ?? t.danger.market}`, open(t.danger.market));
      break;
    case 'place':
      act(
        'go',
        t.place.stays ? 'Change it' : 'Open',
        { to: t.place.stays ? 'stay' : 'go', run: () => t.place.go() },
        r.off ? { off: r.off } : {},
      );
      // The same menu position can now mean the opposite. Never replay a toggle by position.
      if (t.place.notify) {
        const watch = t.place.notify;
        act(watch.on ? 'stop-watch' : 'start-watch', watch.title, { to: 'go', run: watch.run }, { also: 'watch alert notify' });
      }
      if (t.place.chartPreview) act('charts', 'Check matches for charts', { to: 'line', ...t.place.chartPreview });
      if (t.place.openScan) act('rules', 'Open scan rules', { to: 'go', run: t.place.openScan }, { also: 'scanner edit conditions' });
      break;
    case 'look':
      act('look', 'See this account', seeAccount(s, t.address));
      break;
    case 'more':
      act('take', 'Go on with this', { to: 'line', text: t.line });
      break;
    case 'word': {
      const w = t.word;
      act('use', 'Use it', { to: 'line', text: `${w.word} ` });
      if ('line' in w) act('edit', 'Change it…', { to: 'ask', ask: askWord(wording(s), w.word, w.line) }, { off: undefined });
      act(
        'drop',
        'Forget this word',
        {
          to: 'stay',
          run: () => void s.mine.drop(w.word),
          undo: { words: `forgetting “${w.word}”`, still: () => !s.mine.word(w.word), do: { to: 'stay', run: () => void s.mine.keep(w) } },
        },
        { danger: true },
      );
      break;
    }
    case 'step':
      if (r.acts) out.push(...r.acts);
      else if (r.do)
        act(
          'do',
          r.do.to === 'review' ? 'Review' : 'Go on',
          r.do,
          r.id === 'step:again' ? { key: 'mod+.' } : r.id === 'step:undo' ? { key: 'mod+z' } : {},
        );
      break;
    case 'line': {
      if (t.from === 'slip' && t.fixed) act('fix', 'Correct the name', { to: 'line', text: t.fixed });
      else
        act(
          'review',
          r.off ? 'Go on' : 'Review',
          t.said.draft ? { to: 'review', draft: t.said.draft } : { to: 'line', text: t.line },
          r.off ? { off: r.off } : {},
        );
      if (!t.word) act('save', 'Save as a word…', { to: 'ask', ask: askWord(wording(s), '', t.line.trim()) }, { key: 'mod+s' });
      if (t.said.draft && 'market' in t.said.draft && t.said.draft.market) act('open', 'Open its market', open(t.said.draft.market));
      act('copy', 'Copy the line', { to: 'copy', text: t.line.trim() }, { key: 'mod+c' });
      break;
    }
  }
  if (t.is === 'market' || (t.is === 'place' && r.id !== 'beside') || /^(do|set):/.test(r.id)) {
    act('alias', r.word ? 'Change its short word…' : 'Give it a short word…', { to: 'ask', ask: askAlias(s, r) });
    if (r.word) act('unword', 'Forget its short word', { to: 'stay', run: () => void s.mine.drop(r.word!) });
  }
  // An answer is no habit: beside it Enter would throw something away instead of doing nothing.
  if (r.id !== 'question' && !(t.is === 'step' && r.id.startsWith('danger:')) && s.mine.points(r.id) > 0)
    act('forget', 'Forget that I use this', { to: 'stay', run: () => void s.mine.forget(r.id) });
  const keys = ['enter', 'mod+enter', 'alt+enter'] as const;
  const shown = out.map((a, i) => (i < 3 && !a.key ? { ...a, key: keys[i]! } : a));
  return r.gone ? shown.map((a) => ({ ...a, off: GONE })) : shown;
}
