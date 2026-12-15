import { createContext, useContext, useLayoutEffect, type Dispatch, type SetStateAction } from 'react';

// The mounted screen owns each quote. Closing it also clears the command bar.
export type CommandValues = Partial<Record<'portfolio' | 'pnl' | 'available', string | null>>;
export const CommandSource = createContext<Dispatch<SetStateAction<CommandValues>> | null>(null);
export function useCommandValue(key: keyof CommandValues, value: string | null) {
  const publish = useContext(CommandSource);
  useLayoutEffect(() => {
    if (!publish || value === null) return;
    publish((previous) => ({ ...previous, [key]: value }));
    return () => publish((previous) => ({ ...previous, [key]: null }));
  }, [key, publish, value]);
}
