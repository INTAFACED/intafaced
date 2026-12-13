import { createContext, useContext, type ReactNode } from 'react';

const ExactMoneyScopeContext = createContext(false);

export function ExactMoneyScope({ children }: { children: ReactNode }) {
  return <ExactMoneyScopeContext.Provider value={true}>{children}</ExactMoneyScopeContext.Provider>;
}

export function useExactMoneyScope(): boolean {
  return useContext(ExactMoneyScopeContext);
}
