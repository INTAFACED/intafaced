// @vitest-environment happy-dom
/** What a sign-out leaves in the browser, and that nobody adds something to it without saying so. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Mine, shelfOf } from '../base/command/mine';
import type { Plug } from '../plug';
import { keeper } from './kept';
import { STAYS, sweep } from './left-behind';
import { bookOf, type Entry } from './moves/sending/book';

const partial = <T>(one: Partial<T>): T => one as T;
const NEXT = join(import.meta.dirname, '..');
/** Leaves with a sign-out. A new name belongs here, or with its reason in `STAYS`. */
const GOES = [
  'checklist', // Their own sentences. Their account brings them back.
  // Which coin they looked at when an iPhone sent them to its home screen. Their account has it too, for the app there.
  'tell-place',
  // That they were asked about warnings at their protected money: whoever signs in next hasn't been.
  'tell-protected',
  // The parts of their last morning: a limit in it is an amount of money.
  'morning',
  'alone-asks',
  'real-trades-address',
  // The refunds that a wallet of theirs may still ask to send, by number and with that wallet's name.
  'refunds-asked',
  'desk:receipt:*',
  // An order that was refused or filled in part: a market, a size and a price.
  'desk:unseen:*',
  'follow-asks',
  // The order that their own limit held back: a market, a size and a price.
  'held-back',
  // That one press may send an order: whoever signs in next is asked anew.
  'desk:one-click*',
  // Which market and side they last looked at their results of.
  'desk:results',
  // How the list of a public address stands. Held in memory only, and gone with another address.
  'desk:realSort',
  'desk:realTab',
  // Trades whose offer to move the stop to the entry they left, by market and stop price.
  'entry-left',
  'from-wallet-goings',
  'from-wallet-halts',
  'lab-going',
  'last-risk',
  // Which lost trades they played again.
  'lived-again',
  // Up to what a payment may offer a loan: whoever signs in next hasn't allowed any.
  'loan-to-pay',
  'pay-links',
  'pay-made',
  // At which wallet each friend was paid last. Without it the wallet's own list of transfers says so.
  'pay-paid-at',
  'pay-waits',
  // Which payment to a shop they pressed and haven't read the end of. Their account has the payment.
  'shop-pressed',
  'main-key',
  'main-key-shown',
  // Whom the codes pay that they show as a cashier: the address in the link that the shop's owner gave them, which still has it.
  'till-pays',
  // Which sales weren't said aloud yet. Only their numbers, and only on the till that waited for them.
  'till-unheard',
  'till-unheard-usd',
  'protected-draft',
  'protected-flights',
  'protected-requests',
  'protected-theirs',
  'safe-money',
  'safe-money-silence',
  'typed',
  // Orders they began to write, with their amounts.
  'unsent-orders',
  'upcoming-bills',
  'usual-size',
];
/** Names that aren't written out where they are kept. */
const BUILT: Readonly<Record<string, readonly string[]>> = {
  // These pass a name on. Whoever calls them is asked for it.
  'ui/desk/core.tsx': [],
  'live/copy/look-only.ts': [],
  'ui/desk/past/past-plug.ts': [],
  'base/ticket-terms.ts': ['desk:order-preferences'],
  'base/use-loss-unit.ts': ['desk:order-unit', 'phone:order-unit'],
  'base/command/mine.ts': ['command'],
  'ui/desk/parts/scans.ts': ['desk:scans'],
  'ui/rooms/group/page.tsx': ['desk:scans', 'desk:boxes', 'desk:my-layouts'],
};
/** Files that write into the browser by themselves, and what becomes of that. */
const WRITERS: Readonly<Record<string, string>> = {
  'base/around-desk.ts': 'nobody’s',
  'base/around.ts': 'nobody’s',
  'base/command/mine.ts': 'only without a plug that keeps',
  'base/command/voice.ts': 'nobody’s',
  'base/go-on.ts': 'this tab only, and goes with the first look at it',
  'base/invited.ts': 'goes: a leader’s link, nobody’s until somebody signs in and then with their name',
  'base/recorded.ts': 'nobody’s',
  'base/renews.ts': 'this tab only, and goes with the first look at it: how charts and lists stood',
  'base/size.ts': 'nobody’s',
  'base/ended-by-freeze.ts': 'nobody’s',
  'enter/film-behind.ts': 'nobody’s',
  'enter/from-film.ts': 'nobody’s',
  'enter/shown-ahead.ts': 'nobody’s',
  'frame/first.ts': 'nobody’s',
  'frame/index.ts': 'desk:stood',
  'get-paid/invite.ts': 'stays until it is used: whoever comes by a link has no account yet, and it names nobody',
  'live/candles-kept.ts': 'nobody’s',
  'live/copy/kept.ts': 'this tab only',
  'live/door/guest-letter.ts': 'this tab only',
  'live/door/kept.ts': 'this tab only',
  'live/kept.ts': 'every name in GOES and STAYS',
  'live/left-behind.ts': 'what is left of `command` without the typed lines',
  'live/last-picture-take.ts': 'goes, and its file with it (`last-picture.ts`)',
  'live/last-picture.ts': 'goes',
  'live/lines/safe/remote.ts': 'a mark that old bills were taken over',
  'live/lists-kept.ts': 'nobody’s',
  'live/markets/away.ts': 'seen',
  'live/markets/day.ts': 'seen',
  'live/money/place-memory.ts': 'goes, and of two places a yes stays: something lay there',
  'live/money/reads.ts': 'stays: a time, for ten minutes, so that money in Spending isn’t taken for gone',
  'live/moves/sending/book.ts': 'stays with its wallet until it is over: what was sent and has no answer can’t be sent twice',
  'live/orders/pressed.ts': 'stays with its wallet: what was pressed and never left',
  'live/pay/link.ts': 'this tab only, and goes',
  'live/pay/whose-payment.ts': 'nobody’s',
  'live/remembered.ts': 'goes',
  'live/rooms/borrow/index.ts': 'stays with its wallet until it is answered: a loan or a payment back that was signed can’t be done twice',
  'live/setup/index.ts': 'every name that follows them to another computer, each of which is in STAYS, and `setup`',
  'pay-page/calls.ts': 'stays: whoever pays by a link has no account to sign out of, and without it they couldn’t stop it',
  'speech/chosen.ts': 'nobody’s: which language the app and the shop speak on this device',
  'ui/columns/left.ts': 'stays under a name that says nobody: which advice was put away',
  'ui/desk/core.tsx': 'only without a plug that keeps',
  'ui/glass/tone.ts': 'nobody’s',
  'ui/phone-around/guide.ts': 'nobody’s',
};
const files = readdirSync(NEXT, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.|testkit|\/kit\//.test(file))
  .map((file) => ({ file, text: readFileSync(join(NEXT, file), 'utf8') }));
const isIn = (list: readonly string[], name: string): boolean =>
  list.some((one) => (one.endsWith('*') ? name.startsWith(one.slice(0, -1)) : one === name));

beforeEach(() => localStorage.clear());
afterEach(() => void vi.useRealTimers());

// Catches: what somebody asked for, typed or signed, left in the browser for whoever uses it next, because a list of private names had no line for it.
it('takes away everything of theirs that nobody named as staying', () => {
  const theirs = (who: string) => [
    ...GOES.map((name) => `intafaced.next.${who}.${name.replace('*', 'x')}`),
    ...['protected-at', 'ideas-at', 'orders-at'].map((name) => `if.next.${name}.${who}`),
    `intafaced.next.${who}.something new`,
    `intafaced.next.${who}:0x12:exchange:own.last-risk`,
    `intafaced.next.${who}:0x12:test.exchange:own.usual-size`,
  ];
  const others = [
    ...STAYS.map((name) => `intafaced.next.sam.${name.replace('*', 'x')}`),
    ...['visitor.desk:boxes', 'around', 'film.shows', 'size.desk.sharp', 'candles', 'list.markets', 'links-at', 'home-files'].map(
      (name) => `intafaced.next.${name}`,
    ),
    'intafaced.next.migrated.money-safe.v1.sam',
    'if.next.money.0x12.1',
    'intafaced.customer.view.v1',
  ];
  for (const key of [...theirs('sam'), ...theirs('kim'), ...others]) localStorage.setItem(key, '1');
  // Sam is signed in: only what Kim left goes.
  sweep('sam');
  expect(Object.keys(localStorage).sort()).toEqual([...theirs('sam'), ...others].sort());
  sweep(null);
  expect(Object.keys(localStorage).sort()).toEqual([...others].sort());
});

// Catches: the addresses of somebody's savings left in the browser after they signed out, because a list of places had no line for it (#21341).
it('takes away where their money lies, for every place, and leaves a yes only where a silent total needs it', () => {
  const places = files.flatMap(({ text }) => [...text.matchAll(/createPlaceMemory\('([^']+)'\)/g)].map(([, name]) => name!));
  expect(places.length).toBeGreaterThan(3);
  const key = (name: string, who = 'sam') => `if.next.${name}.${who}`;
  for (const name of places) {
    localStorage.setItem(key(name), '["0x12ab"]');
    localStorage.setItem(key(name, 'kim'), '[]');
    localStorage.setItem(key(name, 'lee'), '["0x12');
  }
  for (const who of ['sam', null, 'kim', null]) sweep(who);
  expect({ ...localStorage }).toEqual({ [key('orders-at')]: 'true', [key('savings-at')]: 'true' });
  // for orders each of their wallets has its own, which says more than the yes of before, and none of their addresses stays
  const at = (wallet: string, who = 'sam') => `${key('orders-at', who)} ${wallet}`;
  localStorage.setItem(at('0x12ab'), '[]');
  localStorage.setItem(at('0x34cd', 'kim'), '[]');
  localStorage.setItem(at('0x56ef', 'kim'), '["Base"]');
  sweep('sam');
  expect(localStorage.getItem(at('0x12ab'))).toBe('[]');
  sweep(null);
  expect({ ...localStorage }).toEqual({ [key('orders-at', 'kim')]: 'true', [key('savings-at')]: 'true' });
});

// Catches: typed order lines with their amounts staying behind under a name that stays (#20763), also those an older version kept; to types and to the
// test above it is one name that may stay.
it('leaves of the box how often things are opened and their own short words, and no line, amount or name', () => {
  let user: string | null = 'sam';
  const heard = new Set<() => void>(),
    kept = keeper({ read: () => user, watch: (tell) => (heard.add(tell), () => void heard.delete(tell)) }),
    mine = new Mine(shelfOf(partial<Plug>({ kept })), () => 5),
    key = 'intafaced.next.sam.command';
  sweep('sam');
  mine.recent('long sol $41.25 stop 3%');
  mine.used('market:SOL-PERP', 'sol 41.25');
  mine.last({ row: 'line', act: 'review', text: 'long sol $41.25 stop 3%', here: 'SOL-PERP' });
  mine.keep({ word: 'scalp', line: 'long {market} risk {amount} stop 1%', first: { market: 'sol', amount: '41.25' } });
  mine.keep({ word: 'both', line: 'long {market} {amount} target 41.25', first: {} });
  mine.keep({ word: 'rent', line: 'pay anna {amount}', first: {} });
  mine.keep({ word: 's', row: 'market:SOL-PERP', title: 'Solana 41.25' });
  localStorage.setItem('intafaced.next.visitor.command', JSON.stringify({ uses: {}, words: [], recent: ['long sol $41.25'] }));
  expect(localStorage.getItem(key)).toContain('41.25');

  user = null;
  for (const tell of heard) tell();
  sweep(null);
  expect(JSON.parse(localStorage.getItem(key)!)).toEqual({
    uses: { 'market:SOL-PERP': { points: 1, at: 5, texts: [] } },
    words: [
      { word: 'scalp', line: 'long {market} risk {amount} stop 1%', first: {} },
      { word: 's', row: 'market:SOL-PERP', title: '' },
    ],
    recent: [],
  });
  expect(JSON.stringify({ ...localStorage })).not.toMatch(/41\.25|anna/);
  // The page that lay open has none of it either, and what stays still works.
  user = 'sam';
  for (const tell of heard) tell();
  expect(mine.kept.recent).toEqual([]);
  expect([mine.points('market:SOL-PERP'), mine.wordFor('market:SOL-PERP')]).toEqual([1, 's']);
});

const NEEDED_MS = 15 * 60_000,
  NOW = Date.parse('2026-12-31T12:00:00Z'),
  LONG_AGO = NOW - 2 * NEEDED_MS;
/** One as `moves/sending/send.ts` writes it down. */
const move = (id: string, more: Partial<Entry>): Entry => ({
  id,
  call: null,
  raise: null,
  raisedAt: null,
  by: null,
  until: null,
  kind: 'deposit',
  to: null,
  into: null,
  onward: false,
  passed: null,
  signature: null,
  owner: '0xann',
  account: null,
  asset: 'USDC',
  coin: 'USDC',
  amount: '41.25',
  fee: '0',
  signed: '41.25',
  takes: null,
  network: null,
  way: null,
  door: null,
  gas: null,
  key: id,
  at: LONG_AGO,
  is: 'left',
  code: false,
  approval: null,
  confirmedAt: null,
  sentAt: LONG_AGO,
  endedAt: LONG_AGO,
  nonce: null,
  count: null,
  tx: null,
  why: null,
  back: false,
  doubt: false,
  ended: null,
  ...more,
});
const book = (...moves: readonly Entry[]): (() => string[]) => {
  localStorage.clear();
  const it = bookOf('0xann');
  moves.forEach((one) => it.put(one));
  return () =>
    it
      .list()
      .map(({ id }) => id)
      .sort();
};

// Catches: finished deposits and withdrawals with their amounts staying behind for ever (#20763), and one that ended a moment ago gone while it is still
// what asks before the same amount goes out again; the test above holds only that the others stay.
it('takes the moves that are over, those of a moment ago as soon as nobody needs them', () => {
  vi.useFakeTimers({ now: NOW });
  const left = book(
    move('paid in', { tx: '0x1', count: 3 }),
    move('paid out', { kind: 'withdraw', nonce: '1' }),
    move('stopped', { is: 'over', at: NOW, sentAt: null, endedAt: NOW }),
    move('came back', { is: 'over', back: true }),
    move('just now', { sentAt: NOW - 60_000, endedAt: NOW, tx: '0x2', count: 4 }),
  );
  sweep('sam');
  expect(left()).toHaveLength(5);
  sweep(null);
  expect(left()).toEqual(['just now']);
  vi.advanceTimersByTime(NEEDED_MS - 1);
  expect(left()).toEqual(['just now']);
  vi.advanceTimersByTime(1);
  expect(localStorage.length).toBe(0);
});

// Catches: a sign-out that makes this browser forget money that may be out, so that the same can leave twice; `is: 'left'` alone looks finished.
it('keeps every move that isn’t over, however old, and what tells its payment from the others', () => {
  vi.useFakeTimers({ now: NOW });
  const open: readonly Entry[] = [
    move('waits for them', { is: 'confirm', sentAt: null, endedAt: null }),
    move('begun by Spending', { kind: 'payout', is: 'confirm', endedAt: null, signature: '0x5' }),
    move('halfway', { is: 'sign', onward: true, passed: { at: LONG_AGO, tx: '0x9' }, sentAt: null, endedAt: null }),
    move('going', { is: 'going', endedAt: null, count: 5 }),
    move('no answer', { is: 'asking', endedAt: null, count: 6 }),
    move('left and not there', { kind: 'withdraw', endedAt: null, nonce: '2' }),
    move('on into trading', { kind: 'payout', onward: true, endedAt: null, tx: '0x8' }),
    move('given up without knowing', { is: 'over', doubt: true }),
  ];
  for (const one of open) {
    const left = book(one);
    sweep(null);
    expect(left(), one.id).toEqual([one.id]);
  }
  const both = book(open[4]!, move('its neighbour', { tx: '0x1', count: 5 }), move('paid out', { kind: 'withdraw', nonce: '1' }));
  sweep(null);
  expect(both()).toEqual(['its neighbour', 'no answer']);
  // The exchange has this one, and it is looked for under its own number.
  const taken = book(open[5]!, move('its neighbour', { tx: '0x1', count: 5 }));
  sweep(null);
  expect(taken()).toEqual(['left and not there']);
  // One that can't be read: until somebody can, nothing leaves this wallet.
  localStorage.setItem('if.next.money.0xann.broken', '{');
  sweep(null);
  expect(bookOf('0xann').read()).toBeNull();
});

// Catches: a new private thing that nobody thought about when it was added.
it('knows every name under which something is kept in this browser', () => {
  const CALL =
      /(?:(\.kept|\bkept|\blineKept|keptSilence|keeper\([^)]*\)+)|useStored)!?(?:\?\.)?(?:<[^(]*?>)?\(\s*(?:'([^']*)'|`([^`$]*)\$\{|([^\s,)]+))/g,
    unnamed: string[] = [],
    found = new Set<string>();
  for (const { file, text } of files) {
    // Elsewhere a `kept(` of its own is another thing, such as an answer that a page holds on to.
    const makes = /\bkeeper\(/.test(text) && file !== 'live/kept.ts';
    for (const [call, isKept, plain, begin, other] of text.matchAll(CALL)) {
      if (isKept !== undefined && !makes && !/\.kept\W/.test(call)) continue;
      if (other !== undefined || plain === 'desk:') {
        if (!(file in BUILT)) unnamed.push(`${file}: ${call}`);
        continue;
      }
      const name = `${isKept === undefined ? 'desk:' : ''}${plain ?? begin!}`;
      found.add(name);
      // What is built from a beginning stands with a `*`.
      const isNamed = [...STAYS, ...GOES].some((one) =>
        one.endsWith('*') ? name.startsWith(one.slice(0, -1)) || one === `${name}*` || one === `${name}:*` : one === name,
      );
      if (!isNamed) unnamed.push(`${file}: ${name}`);
    }
  }
  expect(unnamed).toEqual([]);
  expect(found.size).toBeGreaterThan(40);
  for (const name of Object.values(BUILT).flat()) expect(isIn([...STAYS, ...GOES], name), name).toBe(true);
  expect(
    files
      .filter(({ text }) => /\b(?:setItem|keptHere\.set|box\.set)\(/.test(text))
      .map(({ file }) => file)
      .sort(),
  ).toEqual(Object.keys(WRITERS).sort());
});
