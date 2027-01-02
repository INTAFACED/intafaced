/**
 * What stays in this browser of somebody who isn't signed in any more. Everything kept under a person's name (`intafaced.next.<person>.<name>`) leaves with
 * them, unless it is named here with the reason why it stays. So a new thing goes without anybody remembering it, and `left-behind.test.ts` asks whoever
 * adds one to say which it is. When they come back, the service says what became of whatever left.
 */
import { walletOf } from '../../features/protocol/embedded-wallet/leaving';

import type { Kept, Word } from '../base/command/mine';
import type { Entry } from './moves/sending/book';

/** A `*` at the end stands for anything after it. */
export const STAYS: readonly string[] = [
  // How they set up their screens. Nobody else keeps it, and no balance or amount of money is in it.
  'watchlist',
  // Cash a cashier took that the shop's book doesn't have yet: without it a customer's money would be missing there. Gone as soon as it is written down.
  'shop-cash',
  'shop-cash-usd',
  'till-shop', // Whether this browser is at a shop's till, no name and no amount. Without it a cashier could take the shop's money into a wallet of their own.
  'till-sound', // Only the on/off switch on this device, never a shop, receipt or amount.
  'desk:desk',
  'desk:boxes',
  'desk:my-layouts',
  'desk:stood',
  'desk:chart*',
  // When each of these was changed last, so that what they changed here without a connection still reaches their account (`live/setup`).
  'setup',
  'desk:drawings:*',
  'desk:scans',
  'desk:keys',
  'desk:keys-enabled',
  'desk:order-preferences',
  'desk:order-unit',
  'largest-slippage', // Two percentages, no amount.
  'desk:alert-sound', // On or off, and how loud, on this device.
  'desk:tape-from',
  'phone:order-unit',
  'phone:pro',
  'order-margins',
  'tax-as', // Which coins count as sold first and the currency beside the dollar. No amount.
  'had-trades',
  'height-*',
  'first-look-tools',
  'first-look-dismissed',
  // What they were told or have read already, as marks and times: without them it is said a second time.
  'tell-asks',
  'referral-no',
  'till-unnamed', // That they want no name for their shop now. Yes or no, and no name.
  'one-line-noticed',
  'answers-read',
  'ideas-settled',
  'desk:here',
  'desk:gap-read',
  'desk:by-hand', // How many orders they sent through the review, up to ten, and that they answered the one offer. No market and no amount.
  'desk:trade-read',
  'desk:trade-told',
  // Public prices from the moment they left, for what moved since.
  'seen',
  // A trade of theirs is without its stop. They have to hear that when they come back.
  'desk:bare',
  // Which wallet opens here. None of it is a key.
  'wallet',
  'wallet-passkey',
  'made-wallet',
  // Yes or no: something in their own wallet acts by itself. Without it "Everything is off" would stand there while nobody can ask that wallet.
  'alone-wallet-acts',
  // How often they open what, and their own short words. Every line they typed goes out of it, see `ownWords`.
  'command',
];
const stays = (name: string): boolean => STAYS.some((one) => (one.endsWith('*') ? name.startsWith(one.slice(0, -1)) : name === one));

/** These stand where a person's name would, and belong to nobody: public lists, this screen's size, how far the opening came, a leader's link that was
 * opened before anybody signed in. */
const NOBODYS: ReadonlySet<string> = new Set([
  'visitor',
  'around',
  'film',
  'size',
  'candles',
  'list',
  'links-at',
  'recorded',
  'migrated',
  'invited',
]);
/**
 * A trading account's own begin with its person: `<person>:<wallet>:<exchange>:<account>`. A name without a second part (`home-files`, the version whose
 * files are here) is nobody's either.
 */
const KEY = /^intafaced\.next\.([^.:]+)(?::[^.]*)?\.(.+)$/;
/** Written the other way round, before there was one way: where some of their money lies (`money/place-memory.ts`). */
const OTHER = /^if\.next\.([a-z]+-at)\.(.+)$/;
/**
 * Of these a yes stays, without a name, address or amount: something lay there. While its service is away, nothing else tells whoever comes back that their
 * total is without it. Of the others nothing stays: a read of them that fails says so to everybody.
 */
const LEAVES_A_YES: ReadonlySet<string> = new Set(['orders-at', 'savings-at']);

/** What the box finds by itself: a market, a room, something to do. Never a typed line, an address or somebody's name behind an @. */
const isPlainId = (id: string): boolean => !/^more:|0x[0-9a-f]{4}|[@$]|\s\S*\d|\d{6}/i.test(id);
/** A line of their own that says how they trade, "long {market} risk {amount} stop 1%". One that still holds an amount, or says whom they pay, goes. */
const isPlainLine = (line: string): boolean =>
  !/0x[0-9a-f]{4}|@|\b(?:pay|send|give|ask|request|charge|withdraw)\b|\b(?:split|share)\b.*\b(?:with|between|among)\b/i.test(line) &&
  line
    .replace(/\{\w+\}/g, '')
    .split(/\s+/)
    .every((word) => !/\d/.test(word) || /^\d+(?:\.\d+)?[%xrhdw]$/i.test(word));
/** Of what the box remembers (`base/command/mine.ts`) only this outlives a sign-out. Null: nothing of it can be read, so all of it goes. */
function ownWords(text: string): string | null {
  try {
    const { uses, words } = JSON.parse(text) as Partial<Kept>,
      kept: Kept = {
        uses: Object.fromEntries(
          Object.entries(uses ?? {}).flatMap(([id, { points, at }]) => (isPlainId(id) ? [[id, { points, at, texts: [] }]] : [])),
        ),
        words: (words ?? []).flatMap((one): Word[] => {
          if ('row' in one) return isPlainId(one.row) ? [{ word: one.word, row: one.row, title: '' }] : [];
          return isPlainLine(one.line) ? [{ word: one.word, line: one.line, first: {} }] : [];
        }),
        recent: [],
      };
    return JSON.stringify(kept);
  } catch {
    return null;
  }
}
function trim(key: string): void {
  const text = localStorage.getItem(key),
    left = text === null ? null : ownWords(text);
  if (left === null) localStorage.removeItem(key);
  else if (left !== text) localStorage.setItem(key, left);
}

/** A move that this browser wrote down (`moves/sending/book.ts`): its wallet, and then its id. */
const MOVE = /^if\.next\.money\.([^.]+)\../;
/**
 * So long a finished move is still needed: the same amount sent once more is asked about first (`AGAIN_MS` in `moves/sending/send.ts`), and the lists
 * of the exchange and of Spending may not have it yet.
 */
export const NEEDED_MS = 15 * 60_000;
/** From when nobody needs it any more. Null: it isn't finished, nobody knows what became of it, or it can't be read. Then it stays. */
function overSince(one: Partial<Entry> | null): number | null {
  if (!one || !((one.is === 'over' && one.doubt === false) || (one.is === 'left' && typeof one.endedAt === 'number'))) return null;
  if (one.is === 'over' && one.sentAt === null) return 0;
  return Math.max(one.sentAt ?? one.at ?? Infinity, one.endedAt ?? 0) + NEEDED_MS;
}
let later: ReturnType<typeof setTimeout> | undefined;
/** Takes away the moves that are over. What may still be out, waits for them or has no answer stays, so that nothing can be sent a second time. */
function sweepMoves(): void {
  const wallets = new Map<string, { key: string; one: Partial<Entry> | null; since: number | null }[]>();
  for (const key of Object.keys(localStorage)) {
    const wallet = MOVE.exec(key)?.[1];
    if (wallet === undefined) continue;
    let one: Partial<Entry> | null = null;
    try {
      one = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Entry> | null;
    } catch {
      // Nobody knows what it was, and until somebody does nothing may leave this wallet.
    }
    wallets.set(wallet, [...(wallets.get(wallet) ?? []), { key, one, since: overSince(one) }]);
  }
  const now = Date.now();
  let next = Infinity;
  for (const moves of wallets.values()) {
    // While one has no answer, or can't be read, the others say which payments of this wallet are not that one.
    const isOpen = moves.some(({ one }) => !one?.is || !['confirm', 'sign', 'left', 'over'].includes(one.is));
    for (const { key, one, since } of moves) {
      if (since === null || (isOpen && (one?.tx !== null || one.count !== null))) continue;
      if (since <= now) localStorage.removeItem(key);
      else next = Math.min(next, since);
    }
  }
  // Signed out, this page may lie open for as long as it wants.
  if (next < Infinity) later = setTimeout(() => sweep(null), Math.min(next - now, NEEDED_MS));
}

/**
 * Something lay there: a yes, and no word where. Nothing did, or nobody can read it: nothing stays. What is kept for each of their wallets
 * (`<person> <wallet>`) becomes one yes for the person, so no address stays. It is newer than a yes from before.
 */
function onlyYes(keys: readonly string[]): void {
  const all = new Map<string, { wallets: boolean; yes: boolean }>();
  for (const key of keys) {
    let was: unknown = null;
    try {
      was = JSON.parse(localStorage.getItem(key) ?? 'null');
    } catch {
      // It goes.
    }
    const [person, yes] = [key.split(' ')[0]!, was === true || (Array.isArray(was) && was.length > 0)],
      [before, wallets] = [all.get(person), key !== person];
    if (wallets) localStorage.removeItem(key);
    if (!before || before.wallets === wallets) all.set(person, { wallets, yes: yes || before?.yes === true });
    else if (wallets) all.set(person, { wallets, yes });
  }
  for (const [key, { yes }] of all)
    if (yes) localStorage.setItem(key, 'true');
    else localStorage.removeItem(key);
}

/** Their own words are names in the list of when what changed, and not all of them stay (`ownWords`). */
function withoutWords(key: string): void {
  const all = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>,
    less = (one: unknown): unknown =>
      typeof one === 'object' && one !== null
        ? Object.fromEntries(Object.entries(one).filter(([name]) => !name.startsWith('command#')))
        : one;
  localStorage.setItem(key, JSON.stringify(Object.fromEntries(Object.entries(all).map(([name, one]) => [name, less(one)]))));
}

let was: string | null = null;
/** Takes away what everybody but `who` left. Null: nobody is signed in. */
export function sweep(who: string | null): void {
  walletOf(who);
  clearTimeout(later);
  const left = who === null && was !== null;
  was = who;
  const places: string[] = [];
  try {
    for (const key of Object.keys(localStorage)) {
      const [, first, second] = KEY.exec(key) ?? [],
        [, other, person] = OTHER.exec(key) ?? [],
        [whose, name] = [first ?? person?.split(' ')[0], second ?? other];
      if (!whose || !name || whose === who || NOBODYS.has(whose)) continue;
      if (name === 'command') trim(key);
      else if (name === 'setup') withoutWords(key);
      else if (other && LEAVES_A_YES.has(other)) places.push(key);
      else if (!stays(name)) localStorage.removeItem(key);
    }
    onlyYes(places);
    // A box that lay open wrote its line down as a visitor's when its person signed out.
    if (left) trim('intafaced.next.visitor.command');
    // The moves stand under a wallet, and while somebody is signed in it can be theirs.
    if (who === null) sweepMoves();
  } catch {
    // Nothing is kept here at all.
  }
}
