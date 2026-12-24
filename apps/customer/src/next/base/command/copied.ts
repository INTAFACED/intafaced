/** "Use my trades" from the search line: a public account as play money. The same calls as the button of the first minutes (`plug/copy.ts`). */
import type { CopyNow, CopyPart } from '../../plug/copy.ts';
import { clock, money } from '../format.ts';
import type { Do } from './rows.ts';
import { val } from './rows.ts';

/** Said wherever an address can be pasted: what happens to it, and to the account it belongs to. */
export const KEEPS = 'we keep the address, for you alone';
const PASTED =
  'Its open trades, orders, coins and dollars come here as play money. Our server reads what is public, and keeps the address with your copy, for you alone. Nothing you do here reaches the real account.';
const LONGEST_MS = 60_000;

const told = (words: string, good = true): Do => ({ to: 'told', words, good });
const work = (run: () => Promise<Do>): Do => ({ to: 'work', run });
const many = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** What is there once nothing more happens by itself. Null: it takes longer than anybody waits here. */
const ended = (copy: CopyPart, press: () => void): Promise<CopyNow | null> =>
  new Promise((done) => {
    const before = val(copy.now.read());
    let stop: () => void = () => undefined;
    let late: ReturnType<typeof setTimeout> | undefined;
    const over = (now: CopyNow | null) => {
      clearTimeout(late);
      stop();
      done(now);
    };
    const look = () => {
      const now = val(copy.now.read());
      const goesOn = !now || now === before || now.at === 'reading' || (now.at === 'read' && !now.asks && !now.refused);
      if (!goesOn) over(now);
    };
    late = setTimeout(() => over(null), LONGEST_MS);
    stop = copy.now.watch(look);
    press();
  });

function after(copy: CopyPart, now: CopyNow | null): Do {
  if (!now) return told('It is still being read. It appears here by itself.', false);
  if (now.at === 'copied') {
    const { at, here, trades, orders, coins, line } = now.made;
    const what = [many(trades, 'trade'), many(orders, 'order'), many(coins, 'coin')].join(', ');
    return told(`Play money, as it stood at ${clock(at)}: ${what}, $${money(here)} in all.${line ? ` ${line}.` : ''}`);
  }
  if (now.at === 'failed') return told(now.words, false);
  if (now.at !== 'read') return told('The copy is gone, and your account from before is back.');
  if (now.refused) return told(now.refused, false);
  return {
    to: 'ask',
    ask: {
      title: 'Put this copy in place of your account?',
      note: now.asks ?? '',
      fields: [],
      go: 'Copy it',
      grave: true,
      done: () => work(async () => after(copy, await ended(copy, () => copy.copy()))),
    },
  };
}

export const useTrades = (copy: CopyPart, address: string): Do =>
  work(async () => after(copy, await ended(copy, () => copy.read({ address }))));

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

export const takeBack = (copy: CopyPart, touched: boolean): Do => ({
  to: 'ask',
  ask: {
    title: 'Clear the copy',
    note: `Your account from before comes back as it was.${touched ? ' What you did on the copy since goes with it.' : ''}`,
    fields: [],
    go: 'Clear it',
    grave: true,
    done: () => work(async () => after(copy, await ended(copy, () => copy.clear()))),
  },
});
