/** Which note goes with a trade, the same on every screen. Writing one is in `write-note.ts`, which comes with its window. */
import type { MarketId, Plug, Time } from '../plug';
import type { Noted, TradeNote } from '../plug/notes';
import { NOT_YET } from './known';
import { tradeKey } from './trade-key';
import { useLive } from './use-live';

/** `openedAt` null: there is no trade there yet, so it goes with the next one. */
export interface About {
  readonly market: MarketId;
  readonly openedAt: Time | null;
}
/** All of them. Null: not read, or there is no account of their own here. */
export function useNoted(plug: Pick<Plug, 'notes'>): Noted | null {
  const now = useLive(plug.notes?.read ?? NOT_YET);
  return 'value' in now ? now.value : null;
}
export const noteOf = (noted: Noted | null, { market, openedAt }: About): TradeNote | null =>
  (openedAt === null ? noted?.planned.get(market) : noted?.of.get(tradeKey({ market, openedAt }))) ?? null;
