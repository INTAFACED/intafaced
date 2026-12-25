import { createContext, useContext, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { Dec, Draft, Known, Live, Preview } from '../../plug';
import type { Held } from './parts';

type Proposal = {
  draft: Extract<Draft, { do: 'open' | 'ladder' }>;
  preview: Preview;
  move: (to: Dec) => void;
  movePrice: (to: Dec) => void;
  moveTarget: (to: Dec) => void;
  /** One end of the price band of a ladder. */
  moveEnd: (end: 'from' | 'to', to: Dec) => void;
};
function makeLink() {
  const events = new Set<() => void>();
  let plan: Proposal | null = null;
  const stops = new Map<string, (price: Dec) => void>();
  return {
    stops,
    read: () => plan,
    watch: (f: () => void) => {
      events.add(f);
      return () => {
        events.delete(f);
      };
    },
    update: (next: Proposal | null) => {
      plan = next;
      events.forEach((f) => f());
    },
  };
}
const Context = createContext<ReturnType<typeof makeLink>>(null!);
export function TicketLink({ children }: { children: ReactNode }) {
  const link = useMemo(makeLink, []);
  return <Context.Provider value={link}>{children}</Context.Provider>;
}
export const useLink = () => useContext(Context);
/** The same for the chart, which knows only one hand. */
export function heldOf(link: ReturnType<typeof makeLink>): Live<Held | null> {
  let last: Proposal | null = null,
    said: Known<Held | null> = { is: 'known', value: null, at: Date.now() };
  return {
    watch: link.watch,
    read: () => {
      const plan = link.read();
      if (plan !== last) {
        last = plan;
        said = {
          is: 'known',
          value: plan && {
            draft: plan.draft,
            preview: plan.preview,
            move: (what, to) => {
              if (what === 'stop') plan.move(to);
              else if (what === 'price') plan.movePrice(to);
              else if (what === 'from' || what === 'to') plan.moveEnd(what, to);
              else plan.moveTarget(to);
            },
          },
          at: Date.now(),
        };
      }
      return said;
    },
  };
}
export function useProposal(market: string) {
  const link = useLink();
  const proposal = useSyncExternalStore(link.watch, link.read);
  if (proposal?.draft.market === market) return proposal;
  return null;
}
