/** What a ticket begins with: the sizes and the leverage nobody has picked yet. What somebody picked is in `ticket-terms.ts`. */
import { modeIn } from './free-in';
import { LOSS_LEVERAGE } from './loss';
import type { Dec, Market, Setting } from '../plug';
import type { Picked, Picks } from './ticket-terms';

export const defaults = {
  kind: 'market' as 'market' | 'limit',
  leverage: LOSS_LEVERAGE,
  sizes: [10, 25, 50, 100],
  sounds: false,
};
const whole = (v: Dec | undefined): v is Dec => typeof v === 'string' && /^[1-9]\d{0,3}$/.test(v);

export const readMargin = (one: Picked | undefined) => {
  const mode = one?.marginMode;
  return {
    leverage: whole(one?.leverage) ? one.leverage : null,
    marginMode: mode === 'cross' || mode === 'isolated' ? mode : null,
  };
};

/** The exchange's leverage is not a default for a new trade. A position already open keeps its own terms.
 * An explicit request stays intact for the order checks, even when it exceeds the market limit. */
export function ticketTerms(
  m: Pick<Market, 'isolatedOnly' | 'maxLeverage'>,
  open: Setting | undefined,
  picked: ReturnType<typeof readMargin>,
  usual: Dec,
  set: Setting | null,
  explicit: Picked = {},
) {
  const fallback = whole(usual) ? usual : LOSS_LEVERAGE;
  return {
    leverage: explicit.leverage ?? open?.leverage ?? String(Math.min(Number(picked.leverage ?? fallback), m.maxLeverage ?? 1)),
    marginMode: explicit.marginMode ?? modeIn(m, open?.marginMode, picked.marginMode ?? set?.marginMode) ?? null,
  };
}

/** The leverage and the margin of a new trade that names none: those on the ticket, never what the exchange happens to be set to. */
export const usualTerms = (
  m: Pick<Market, 'id' | 'isolatedOnly' | 'maxLeverage'>,
  picked: Picks | undefined,
  usual: Dec | undefined,
  set: Setting | null,
) => ticketTerms(m, undefined, readMargin(picked?.[m.id]), usual ?? LOSS_LEVERAGE, set);
