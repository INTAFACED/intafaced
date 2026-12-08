/**
 * What a desk around the venue widgets asks of them, set once by the desk that draws them: whether balances are hidden
 * (privacy mode) and the order defaults the account keeps for perpetuals. The perp desk provides both.
 */
import { createContext, useContext } from 'react';
import { HIDDEN_MASK } from '@intafaced/ui/lit';
import type { DeskOrderDefaults } from '@intafaced/contracts/desk-settings-preferences';
import type { VenueFill, VenueTimeInForce } from '@intafaced/contracts/trade-venue-door';
import type { ActionResult } from '../../../features/trade/venue/VenueKit';

/** What happens on a desk, told to the desk around it (the perp desk's sounds). */
export interface DeskEvents {
  /** The desk is drawn on its markets. */
  ready(): void;
  /** The account's fills, each time the venue's record of them is read. */
  fills(owner: string, fills: readonly VenueFill[]): void;
  /** What sending an order came to. */
  answered(answer: ActionResult): void;
}

export type DeskView = {
  /**
   * Privacy mode: every balance, margin, profit or loss, size, and entry or order price on the desk is drawn as a mask,
   * and the chart draws none of the account's lines (a line on a priced axis is its price).
   */
  hideBalances: boolean;
  /** The account's perpetual order defaults; undefined on a desk that offers no choice (the ticket keeps its own). */
  orders?: DeskOrderDefaults;
  events?: DeskEvents;
};

const DeskViewContext = createContext<DeskView>({ hideBalances: false });
export const DeskViewProvider = DeskViewContext.Provider;
export const useDeskView = () => useContext(DeskViewContext);

/** A balance figure as the desk shows it: the mask while privacy mode is on. */
export function useBalance(): (text: string) => string {
  const { hideBalances } = useDeskView();
  return (text) => (hideBalances ? HIDDEN_MASK : text);
}

/**
 * The time in force a limit order starts on: the one the person chose when the market offers it, else the market's own
 * first (as the ticket did before there was a choice). A market order always goes immediate or cancel.
 */
export function limitTimeInForce(chosen: DeskOrderDefaults | undefined, offered: readonly VenueTimeInForce[]): VenueTimeInForce {
  const pick = chosen?.timeInForce;
  return pick !== undefined && offered.includes(pick) ? pick : (offered[0] ?? 'GTC');
}

/**
 * The time in force a limit on the ticket's market starts on, and so the price Shift+B and the book's Long limit key
 * use: the one chosen on the ticket for itself when the market offers it, else the saved default (limitTimeInForce).
 */
export function ticketTimeInForce(
  chosen: VenueTimeInForce | null,
  defaults: DeskOrderDefaults | undefined,
  offered: readonly VenueTimeInForce[],
): VenueTimeInForce {
  return chosen !== null && offered.includes(chosen) ? chosen : limitTimeInForce(defaults, offered);
}
