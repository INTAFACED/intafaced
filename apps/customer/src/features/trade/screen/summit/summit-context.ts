import { createContext, useContext } from 'react';

export const SummitMode = createContext(false);
export const useSummit = () => useContext(SummitMode);
