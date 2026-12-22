import { createContext, useContext } from 'react';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import type { DeskOrderDefaults } from '@intafaced/contracts/desk-settings-preferences';
import type { VenueFill, VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';
import type { ActionResult } from '../../venue/VenueKit';

export interface DeskEvents {
  ready(): void;
  fills(owner: string, fills: readonly VenueFill[]): void;
  answered(answer: ActionResult): void;
}

export type DeskView = {
  hideBalances: boolean;
  orders?: DeskOrderDefaults;
  holdToClose?: boolean | 'unread';
  events?: DeskEvents;
};

const DeskViewContext = createContext<DeskView>({ hideBalances: false });
export const DeskViewProvider = DeskViewContext.Provider;
export const useDeskView = () => useContext(DeskViewContext);

export function useBalance(): (text: string) => string {
  const { hideBalances } = useDeskView();
  return (text) => (hideBalances ? HIDDEN_MASK : text);
}

export function limitTimeInForce(chosen: DeskOrderDefaults | undefined, offered: readonly VenueTimeInForce[]): VenueTimeInForce {
  const pick = chosen?.timeInForce;
  return pick !== undefined && offered.includes(pick) ? pick : (offered[0] ?? 'GTC');
}

export function ticketTimeInForce(
  chosen: VenueTimeInForce | null,
  defaults: DeskOrderDefaults | undefined,
  offered: readonly VenueTimeInForce[],
): VenueTimeInForce {
  return chosen !== null && offered.includes(chosen) ? chosen : limitTimeInForce(defaults, offered);
}
