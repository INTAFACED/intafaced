import { createContext, useContext } from 'react';

/**
 * Where a panel's body draws its own keys: the panel's head row, before its ⋮ menu. Undefined outside a desk panel (the
 * body draws them itself), null until the head row is drawn.
 */
const PanelKeysContext = createContext<HTMLElement | null | undefined>(undefined);

export const PanelKeysProvider = PanelKeysContext.Provider;

export const usePanelKeys = () => useContext(PanelKeysContext);
