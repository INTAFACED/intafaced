/** "What do I have?": the money at the exchange, counted once, and what can't be counted from an address said beside it. */
import { num } from '../../../customer/src/next/night/words';
import { sum, shortName, text, type Amount } from '../../../customer/src/next/night/sums';
import type { Reading } from '../../../customer/src/next/night';
import { openIn } from './account';

const CENT = 10n ** 16n;
/** In cents, always rounded down: what somebody has is never said larger than it is, and a loss never smaller. */
export function dollars(amount: Amount): string {
  const cents = amount >= 0n ? amount / CENT : -((-amount + CENT - 1n) / CENT);
  const [whole = '0', part = ''] = num((cents < 0n ? -cents : cents) * CENT, 2).split('.');
  return `${cents < 0n ? '−' : ''}$${whole}.${part.padEnd(2, '0')}`;
}

export interface Trade {
  readonly market: string;
  /** "Long 0.5" */
  readonly size: string;
  readonly worth: string;
  /** "+$12.40", "−$3.00" */
  readonly profit: string;
}
export interface Have {
  /** "$12,345.67". Null: it can't be told, and that is never a zero. */
  readonly total: string | null;
  /** The same, not rounded. */
  readonly exact: string | null;
  readonly words: string;
  readonly trades: readonly Trade[];
  /** What isn't in the figure. */
  readonly notes: readonly string[];
}

export function haveOf({ account, look }: Pick<Reading, 'account' | 'look'>): Have {
  const { places, terms } = account;
  const open = openIn(account);
  const notes: string[] = [];
  const profit = sum(open.map((one) => one.profit));
  /** All USDC beside the lists. An account that shares its money has everything in it. */
  const beside = terms.dollars === null ? null : terms.dollars + profit;
  let total: Amount | null = null;
  if (terms.marginMode === 'one for all') total = beside;
  else if (terms.marginMode === 'by list' && beside !== null) {
    total = beside;
    for (const { list, equity, positions } of places) {
      const worth = equity + sum(positions.filter(({ marginOwn }) => marginOwn).map(({ margin }) => margin));
      if (worth === 0n) continue;
      const money = list === '' ? 'USDC' : (positions.map(({ coin }) => look.market(coin)?.money).find((one) => one !== undefined) ?? null);
      if (money === 'USDC') total += worth;
      else
        notes.push(
          money === null
            ? `Not counted: money on the list ${list}, because I can’t read which money it is.`
            : `Not counted: ${num(worth, 2)} ${money} on the list ${list}.`,
        );
    }
  }
  if (terms.marginMode === 'one for all') {
    const others = [...new Set(open.flatMap(({ coin }) => look.market(coin)?.money ?? []))].filter((one) => one !== 'USDC');
    if (others.length > 0) notes.push(`Not counted: what you hold in ${others.join(' and ')}.`);
  }
  if (terms.loans === null) notes.push('I couldn’t read whether there is a loan.');
  else if (terms.loans > 0n) notes.push(`You owe ${dollars(terms.loans)} there, and it isn’t taken off.`);
  if (terms.subAccountsInUse === null && terms.role === 'person') notes.push('I couldn’t read whether there are sub-accounts.');
  else if ((terms.subAccountsInUse ?? 0) > 0) notes.push('Not counted: your sub-accounts. Each has an address of its own.');
  notes.push('Coins you bought outright aren’t counted.');
  return {
    total: total === null ? null : dollars(total),
    exact: total === null ? null : text(total),
    words:
      total === null
        ? 'I can’t tell. The exchange didn’t give me all of your money.'
        : open.length === 0
          ? 'All of it in dollars, and no trade is open.'
          : `Your dollars, with what ${open.length === 1 ? 'your open trade' : `your ${open.length} open trades`} would make or lose right now.`,
    trades: [...open]
      .sort((a, b) => (a.value > b.value ? -1 : a.value < b.value ? 1 : 0))
      .map(({ coin, side, size, value, profit: made }) => ({
        market: shortName(coin),
        size: `${side === 'long' ? 'Long' : 'Short'} ${num(size)}`,
        worth: dollars(value),
        profit: `${made > 0n ? '+' : ''}${dollars(made)}`,
      })),
    notes,
  };
}
