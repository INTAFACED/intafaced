/** "Use my trades" from the search line: a public account as play money. The same calls as the button of the first minutes (`plug/copy.ts`). */
import type { CopyNow, CopyPart } from '../../plug/copy.ts';
import { clock, money } from '../format.ts';
import type { Do } from './rows.ts';

/** Said wherever an address can be pasted: what happens to it, and to the account it belongs to. */
export const KEEPS = 'we keep the address, for you alone';
const PASTED =
  'Its open trades, orders, coins and dollars come here as play money. Our server reads what is public, and keeps the address with your copy, for you alone. Nothing you do here reaches the real account.';
const LONGEST_MS = 60_000;

const told = (words: string, good = true): Do => ({ to: 'told', words, good });
const work = (run: () => Promise<Do>): Do => ({ to: 'work', run });
const yes = (title: string, note: string, go: string, done: () => Do): Do => ({
  to: 'ask',
  ask: { title, note, fields: [], go, grave: true, done },
});
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Null: it takes longer than anybody waits here. */
function inTime(press: Promise<CopyNow>): Promise<CopyNow | null> {
  let late: ReturnType<typeof setTimeout> | undefined;
  const over = new Promise<null>((take) => {
    late = setTimeout(() => take(null), LONGEST_MS);
  });
  return Promise.race([press, over]).finally(() => clearTimeout(late));
}

function after(copy: CopyPart, now: CopyNow | null): Do {
  if (!now) return told('It is still being read. It appears here by itself.', false);
  if (now.at === 'failed') return told(now.words, false);
  if (now.at === 'copied') {
    if (now.refused) return told(now.refused, false);
    if (now.asks) return yes('Clear the copy, and what you did on it?', now.asks, 'Clear it', () => takeBack(copy));
    const { at, here, trades, orders, coins, line } = now.made;
    const what = [many(trades, 'trade'), many(orders, 'order'), many(coins, 'coin')].join(', ');
    return told(`Play money, as it stood at ${clock(at)}: ${what}, $${money(here)} in all.${line ? ` ${line}.` : ''}`);
  }
  if (now.at !== 'read') return told('The copy is gone, and your account from before is back.');
  if (now.refused) return told(now.refused, false);
  return yes('Put this copy in place of your account?', now.asks ?? '', 'Copy it', () =>
    work(async () => after(copy, await inTime(copy.copy()))),
  );
}

export const useTrades = (copy: CopyPart, address: string): Do => work(async () => after(copy, await inTime(copy.read({ address }))));

export const askTrades = (copy: CopyPart): Do => ({
  to: 'ask',
  ask: {
    title: 'Use my trades',
    note: PASTED,
    fields: [{ id: 'address', label: 'Public Hyperliquid address', first: '', hint: '0x…' }],
    go: 'Read account',
    done: ({ address = '' }) => (address.trim() ? useTrades(copy, address) : { field: 'address', words: 'This is still empty.' }),
  },
});

/** At once while the copy is as it came: the same address brings it again. Once they have traded on it, the service refuses, and this asks. */
export const takeBack = (copy: CopyPart): Do => work(async () => after(copy, await inTime(copy.clear())));
