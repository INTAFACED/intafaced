/** The form for a trade that a sentence left something out of: it opens with all that was said, to the last digit. */
import type { Row } from '../../base/command/index.ts';
import type { Plug } from '../../plug.ts';
import type { Asks } from '../../plug/heard.ts';
import { idOf, known, type Page } from './trail.ts';

/** Null: the form counts in dollars and couldn't hold all of it, so the question itself stands there with whole lines that answer it. */
export type FormPage = Extract<Page, { k: 'trade' | 'swap' }>;
export function pageOf(plug: Plug, asks: Asks): FormPage | null {
  const { market, side, usd, coins, share, risk, lever, at, stop, target } = asks,
    m = known(plug.markets.read())?.find((x) => x.id === market);
  if (!m || typeof target === 'object' || share !== undefined || (risk && 'share' in risk)) return null;
  const id = idOf(plug, market);
  if (m.kind === 'spot') {
    if (risk || lever || stop || target) return null;
    return {
      k: 'swap',
      id,
      way: 'buy',
      ...(usd ? { amount: usd } : coins ? { amount: `${coins} ${m.base.toLowerCase()}` } : {}),
      ...(at ? { at } : {}),
    };
  }
  // A price without an end, a stop said as "none" and no amount: the form would put its own stop there.
  if (coins || stop === 'none') return null;
  return {
    k: 'trade',
    id,
    market,
    side,
    ...(usd ? { amount: usd } : {}),
    ...(risk ? { risk: risk.usd } : {}),
    ...(lever ? { lever: Number(lever) } : {}),
    ...(at ? { at } : {}),
    ...(stop ? { stop } : {}),
    ...(target && target !== 'none' ? { target } : {}),
  };
}
/** Where a row of a sentence leads while something of it is open. Null: nowhere, or it is whole. */
export const formOf = (plug: Plug, r: Row | undefined): FormPage | null =>
  r?.heard && r.off && !r.gone && r.asks ? pageOf(plug, r.asks) : null;
