import { createContext, useContext, useId, useRef, type ReactNode } from 'react';
import { useLifetime } from '../../../shared/lifetime';
import { keyOf } from '../../../shared/object-key';

type Once = { claim: (key: string, owner: string) => boolean; release: (key: string, owner: string) => void };
const RefusalOnce = createContext<Once | null>(null);
export function RefusalOnceProvider({ children }: { children: ReactNode }) {
  const owners = useRef(new Map<string, string>());
  const store = useRef<Once>({
    claim: (key, owner) => {
      const held = owners.current.get(key);
      if (held === undefined) owners.current.set(key, owner);
      return held === undefined || held === owner;
    },
    release: (key, owner) => {
      if (owners.current.get(key) === owner) owners.current.delete(key);
    },
  });
  return <RefusalOnce.Provider value={store.current}>{children}</RefusalOnce.Provider>;
}

export function useSaidOnce(key: string): () => boolean {
  const once = useContext(RefusalOnce);
  const id = useId();
  useLifetime(() => once?.release(key, id), `${keyOf(once)}|${key}|${id}`);
  return () => !once || once.claim(key, id);
}
