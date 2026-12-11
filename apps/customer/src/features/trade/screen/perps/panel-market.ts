import { createContext, useContext } from 'react';

const PanelMarketContext = createContext<{ symbol: string; asset: string } | null>(null);

export const PanelMarketProvider = PanelMarketContext.Provider;

export const usePanelMarket = () => useContext(PanelMarketContext);
