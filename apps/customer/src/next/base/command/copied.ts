/** "Use my trades" from the search line: a public account as play money. The same calls as the button of the first minutes (`plug/copy.ts`). */
import type { CopyNow, CopyPart } from '../../plug/copy.ts';
import { usd } from '../cents.ts';
import { clock } from '../format.ts';
import type { Do } from './rows.ts';

/** Said wherever an address can be pasted: what happens to it, and to the account it belongs to. */
export const KEEPS = 'we keep the address, for you alone';
const PASTED =
  'Its open trades, orders, coins and dollars are copied into your account here. Our server reads what is public, and keeps the address with your copy, for you alone. Nothing you do here reaches the account it came from, and the copy isn’t real money.';
const LONGEST_MS = 60_000;

type How = 'read' | 'copy' | 'clear';
/** Where a question stands: in a window of the box, or, on a page without one, on the line itself, whose next press is the yes. */
type Asks = 'window' | 'line';
type Question = Extract<CopyNow, { at: 'read' | 'copied' }>;

/** A command can stay open across a new read. Its yes belongs to the question that was shown. */
function current(copy: CopyPart, shown: Question): boolean {
  const read = copy.now.read();
  if (read.is !== 'known' || read.value.at !== shown.at) return false;
  const now = read.value;
  return now === shown || (shown.revision !== undefined && shown.revision === now.revision && shown.asks === now.asks && !now.refused);
}

const told = (words: string, good = true): Do => ({ to: 'told', words, good });
const yes = (title: string, note: string, go: string, done: () => Do): Do => ({
  to: 'ask',
  ask: { title, note, fields: [], go, grave: true, done },
});
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function after(copy: CopyPart, how: How, now: CopyNow | null | 'late', asks: Asks): Do {
  if (now === null) return told('You asked for something newer, so that one counts.', false);
  if (now === 'late' || now.at === 'reading') return told('This takes longer than usual. It appears here by itself.', false);
  if (now.at === 'failed') return told(now.words, false);
  if (now.at === 'none')
    return how === 'clear' ? told('The copy is gone, and your account from before is back.') : told('Nothing was copied.', false);
  if (now.refused) return told(now.refused, false);
  if (now.asks && asks === 'line') return told(now.asks, false);
  if (now.at === 'read') return yes('Put this copy in place of your account?', now.asks ?? '', 'Copy it', () => copyIt(copy, asks, now));
  if (now.asks) return yes('Clear the copy, and what you did on it?', now.asks, 'Clear it', () => takeBack(copy, asks, now));
  const { at, here, trades, orders, coins, line } = now.made;
  const what = [many(trades, 'trade'), many(orders, 'order'), many(coins, 'coin')].join(', ');
  const back = how === 'clear' ? 'Your account from before is back. ' : '';
  return told(`${back}Copied, as it stood at ${clock(at)}: ${what}, ${usd(here)} in all.${line ? ` ${line}.` : ''}`);
}

/** Waits as long as anybody waits here, and says what became of it. `home`: where a visitor sees it, who has no account that it could go into. */
const press = (copy: CopyPart, how: How, asks: Asks, send: () => Promise<CopyNow | null>, home?: Do): Do => ({
  to: 'work',
  run: async () => {
    let late: ReturnType<typeof setTimeout> | undefined;
    const over = new Promise<'late'>((take) => {
      late = setTimeout(() => take('late'), LONGEST_MS);
    });
    const now = await Promise.race([send(), over]).finally(() => clearTimeout(late));
    return home && now !== 'late' && now?.at === 'read' && now.visiting ? home : after(copy, how, now, asks);
  },
});

/** What was typed for the last reading that a line sent: a key that only trades is read as the account it trades for, which has another address. */
const sent = new WeakMap<
  CopyPart,
  { readonly typed: string; readonly found: string | null; readonly at: number; readonly revision?: number }
>();

/** Somebody without an account: what was read stands on Home, with the way to an account that keeps it. */
export const readFor = (copy: CopyPart, address: string, home: Do): Do => press(copy, 'read', 'window', () => copy.read({ address }), home);

const useTrades = (copy: CopyPart, address: string, asks: Asks): Do =>
  press(copy, 'read', asks, async () => {
    const now = await copy.read({ address });
    if (now?.at === 'read') sent.set(copy, { typed: address, found: now.found.address, at: now.found.at, revision: now.revision });
    return now;
  });

/** The question that stands about exactly what was typed here. Null: none, or the reading is another one's. */
function askedOf(copy: CopyPart, now: CopyNow | null, address: string): string | null {
  const last = sent.get(copy);
  if (now?.at !== 'read' || last?.typed !== address || last.revision !== now.revision || now.refused) return null;
  return last.found === now.found.address && last.at === now.found.at ? now.asks : null;
}

/** Their yes to a copy that takes the place of an account they have traded on. */
const copyIt = (copy: CopyPart, asks: Asks, shown: Extract<Question, { at: 'read' }>): Do =>
  press(copy, 'copy', asks, async () => (current(copy, shown) ? copy.copy() : null));

/** The line of one address. Where the box has no window for a question, the line becomes the yes to it once it was asked: `asks` is that question. */
export function lineOf(
  copy: CopyPart,
  now: CopyNow | null,
  address: string,
  owns = false,
): { readonly asks: string | null; readonly go: Do; readonly means: string } {
  const asks = owns ? askedOf(copy, now, address) : null;
  return asks && now?.at === 'read'
    ? { asks, go: copyIt(copy, 'line', now), means: `copy|${now.revision ?? now.found.at}|${asks}` }
    : { asks: null, go: useTrades(copy, address, owns ? 'line' : 'window'), means: 'read' };
}

export const askTrades = (copy: CopyPart): Do => ({
  to: 'ask',
  ask: {
    title: 'Use my trades',
    note: PASTED,
    fields: [{ id: 'address', label: 'Public Hyperliquid address', first: '', hint: '0x…' }],
    go: 'Read account',
    done: ({ address = '' }) => (address.trim() ? useTrades(copy, address, 'window') : { field: 'address', words: 'This is still empty.' }),
  },
});

/** One press, and no question: it takes nothing from them, and pasting the address again brings it back. */
export const forgetIt = (copy: CopyPart): Do => ({
  to: 'work',
  run: async () => {
    const now = await copy.forget();
    if (now?.at === 'copied' && now.made.address === null) return told('We no longer keep the address. Your copy stays as it is.');
    return told((now?.at === 'copied' && now.refused) || 'That didn’t work, so we still keep the address. Try again.', false);
  },
});

/** At once while the copy is as it came: the same address brings it again. Once they have traded on it, the service refuses, and this asks. */
export const takeBack = (copy: CopyPart, asks: Asks, shown?: Extract<Question, { at: 'copied' }>): Do =>
  press(copy, 'clear', asks, async () => (shown && !current(copy, shown) ? null : copy.clear(!!shown)));
