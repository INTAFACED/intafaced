import { createContext, useContext } from 'react';
import type { VenueMarket } from '../../venue-api';

const PanelMarketContext = createContext<{ symbol: string; asset: string } | null>(null);

export const PanelMarketProvider = PanelMarketContext.Provider;

export const usePanelMarket = () => useContext(PanelMarketContext);

export type PanelRows = { market: string; pick: ((symbol: string) => void) | null; showAll: () => void };

const PanelRowsContext = createContext<PanelRows | null>(null);

export const PanelRowsProvider = PanelRowsContext.Provider;

export const usePanelRows = () => useContext(PanelRowsContext);

export function useRowsMarket() {
  const market = usePanelMarket();
  return usePanelRows()?.pick ? market : null;
}

const HeadTitleAtContext = createContext<HTMLElement | null | undefined>(undefined);

export const HeadTitleAtProvider = HeadTitleAtContext.Provider;

export const useHeadTitleAt = () => useContext(HeadTitleAtContext);

export function pickListed(perps: readonly VenueMarket[], choose: (symbol: string) => void): (symbol: string) => void {
  return (symbol) => {
    if (perps.some((one) => one.symbol === symbol)) choose(symbol);
  };
}

export function useRowPick<Row>(
  rows: readonly Row[],
  keyOf: (row: Row) => string,
  symbolOf: (row: Row) => string,
): { onSelect?: (key: string) => void } {
  const pick = usePanelRows()?.pick;
  if (!pick) return {};
  return {
    onSelect: (key) => {
      const row = rows.find((one) => keyOf(one) === key);
      if (row) pick(symbolOf(row));
    },
  };
}

export function useRowInView(): { selected?: string } {
  const panel = usePanelRows();
  return panel?.pick ? { selected: panel.market } : {};
}
