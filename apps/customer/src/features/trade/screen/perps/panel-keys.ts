import { createContext, useContext } from 'react';

const PanelKeysContext = createContext<HTMLElement | null | undefined>(undefined);

export const PanelKeysProvider = PanelKeysContext.Provider;

export const usePanelKeys = () => useContext(PanelKeysContext);
