/** What a small tile calls a market. A name is never cut there, so it goes to a shorter form that still says which one it is. */
import type { Asset } from '../plug/markets.ts';

/** For a name whose symbol tells nobody what it is, the longest first. */
const SHORTER: Readonly<Record<string, readonly [brief: string, least?: string]>> = {
  'S&P 500': ['S&P'],
  'US Tech 100': ['Tech 100', 'Tech'],
  'US Oil': ['Oil'],
};
/** Whole, shorter, and the least of it. A symbol as long as the name is no shorter form: "SILVER" is wider than "Silver". */
export function calls({ name, symbol }: Pick<Asset, 'name' | 'symbol'>): { of: string; brief: string; least: string } {
  const of = name ?? symbol,
    [brief, least = brief] = SHORTER[of] ?? [symbol.length < of.length ? symbol : of];
  return { of, brief, least };
}
