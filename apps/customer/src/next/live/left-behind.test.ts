// @vitest-environment happy-dom
/** What a sign-out leaves in the browser, and that nobody adds something to it without saying so. */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, expect, it } from 'vitest';
import { STAYS, sweep } from './left-behind';

const NEXT = join(import.meta.dirname, '..');
/** Leaves with a sign-out. A new name belongs here, or with its reason in `STAYS`. */
const GOES = [
  'alone-asks',
  'desk:receipt:*',
  'follow-asks',
  'from-wallet-goings',
  'from-wallet-halts',
  'lab-going',
  'last-risk',
  'pay-links',
  'pay-made',
  'pay-waits',
  'main-key',
  'main-key-shown',
  'protected-draft',
  'protected-flights',
  'protected-requests',
  'protected-theirs',
  'safe-money',
  'safe-money-silence',
  'typed',
  'upcoming-bills',
  'usual-size',
];
/** Names that aren't written out where they are kept. */
const BUILT: Readonly<Record<string, readonly string[]>> = {
  // These pass a name on. Whoever calls them is asked for it.
  'ui/desk/core.tsx': [],
  'live/copy/look-only.ts': [],
  'base/ticket-terms.ts': ['desk:order-preferences'],
  'base/use-loss-unit.ts': ['desk:order-unit', 'phone:order-unit'],
  'base/command/mine.ts': ['command'],
  'ui/desk/parts/scans.ts': ['desk:scans'],
};
/** Files that write into the browser by themselves, and what becomes of that. */
const WRITERS: Readonly<Record<string, string>> = {
  'base/around-desk.ts': 'nobody’s',
  'base/around.ts': 'nobody’s',
  'base/command/mine.ts': 'only without a plug that keeps',
  'base/command/voice.ts': 'nobody’s',
  'base/recorded.ts': 'nobody’s',
  'base/size.ts': 'nobody’s',
  'enter/film-behind.ts': 'nobody’s',
  'enter/from-film.ts': 'nobody’s',
  'enter/shown-ahead.ts': 'nobody’s',
  'frame/first.ts': 'nobody’s',
  'frame/index.ts': 'desk:stood',
  'live/candles-kept.ts': 'nobody’s',
  'live/copy/kept.ts': 'this tab only',
  'live/door/guest-letter.ts': 'this tab only',
  'live/door/kept.ts': 'this tab only',
  'live/kept.ts': 'every name in GOES and STAYS',
  'live/last-picture-take.ts': 'goes, and its file with it (`last-picture.ts`)',
  'live/last-picture.ts': 'goes',
  'live/lines/safe/remote.ts': 'a mark that old bills were taken over',
  'live/lists-kept.ts': 'nobody’s',
  'live/markets/away.ts': 'seen',
  'live/markets/day.ts': 'seen',
  'live/money/place-memory.ts': 'goes',
  'live/money/reads.ts': 'stays: a time, for ten minutes, so that money in Spending isn’t taken for gone',
  'live/moves/sending/book.ts': 'stays with its wallet: what was sent and has no answer can’t be sent twice',
  'live/orders/pressed.ts': 'stays with its wallet: what was pressed and never left',
  'live/pay/link.ts': 'this tab only, and goes',
  'live/pay/whose-payment.ts': 'nobody’s',
  'live/remembered.ts': 'goes',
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
