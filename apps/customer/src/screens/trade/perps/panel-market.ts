import { createContext, useContext } from 'react';

/**
 * The one market a list panel (Positions, Orders) is narrowed to by its own search key, as the redesign does ("BTC ×"):
 * its lists show that market's rows alone. Null when it shows every market, and outside a desk panel.
 */
const PanelMarketContext = createContext<{ symbol: string; asset: string } | null>(null);

export const PanelMarketProvider = PanelMarketContext.Provider;

export const usePanelMarket = () => useContext(PanelMarketContext);
