import { createContext, useContext } from 'react';

// The same panels also render on phones, spot and previously saved desks.
export const SummitMode = createContext(false);
export const useSummit = () => useContext(SummitMode);
