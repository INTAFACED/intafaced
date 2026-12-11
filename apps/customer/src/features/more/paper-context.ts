import { createContext, useContext } from 'react';

export const PaperMode = createContext(false);
export const usePaperMode = () => useContext(PaperMode);
