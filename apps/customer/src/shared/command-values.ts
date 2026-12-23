import { createContext, useContext, useCallback, useImperativeHandle, type Dispatch, type SetStateAction } from 'react';

export type CommandValues = Partial<Record<'portfolio' | 'pnl' | 'available' | 'wallet' | 'trader' | 'market' | 'oneClick', string | null>>;
export const CommandSource = createContext<Dispatch<SetStateAction<CommandValues>> | null>(null);
export function useCommandValue(key: keyof CommandValues, value: string | null) {
  const publish = useContext(CommandSource);
  const receive = useCallback(
    (next: string | null) => {
      publish?.((previous) => (previous[key] === next ? previous : { ...previous, [key]: next }));
    },
    [publish, key],
  );
  useImperativeHandle<string | null, string | null>(publish && value !== null ? receive : null, () => value, [value]);
}
