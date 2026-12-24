/** Where a press leads that was sent: to the trade it was about. A reload in the middle of it lands there too, and that page says what became of it. */
import type { Draft, MarketId, Outcome } from '../../plug.ts';
import type { Page } from './trail.ts';

export type DealPage = Extract<Page, { k: 'deal' }>;
/** Buying a coin opens and closes nothing, so only futures have a trade. */
export const trades = (market: MarketId | null | undefined): market is MarketId => !!market && /-PERP$/i.test(market);
const ABOUT = new Set<Draft['do']>(['open', 'close', 'flip', 'protect']);

/** The trade that an answer is about. Null: nothing went out, or it was about several markets or none. */
export function dealAfter(draft: Draft, out: Outcome): DealPage | null {
  const market = 'market' in draft ? draft.market : null;
  if (!ABOUT.has(draft.do) || !trades(market) || out.result === 'refused') return null;
  return { k: 'deal', market, id: (out.result === 'accepted' && out.orders[0]) || null };
}
/** The trade that a page is about whose own words can't be opened again. */
export function dealOfPage(p: { readonly k: string }): DealPage | null {
  const x = p as Page;
  if (x.k === 'deal') return x;
  if (x.k === 'done') return dealAfter(x.draft, x.out);
  return x.k === 'lost' && trades(x.market) ? { k: 'deal', market: x.market, id: null } : null;
}

/** A press is on its way out: this step of the browser's history says so until there is an answer, so that a reload knows it. */
export function tellPressed(draft: Draft | null): void {
  const market = draft && 'market' in draft && ABOUT.has(draft.do) ? draft.market : null;
  const { pressed: _, ...rest } = (history.state ?? {}) as { pressed?: unknown };
  history.replaceState(trades(market) ? { ...rest, pressed: market } : rest, '');
}
export function pressedIn(state: unknown): DealPage | null {
  const market = (state as { pressed?: unknown } | null)?.pressed;
  return typeof market === 'string' && trades(market) ? { k: 'deal', market, id: null } : null;
}
