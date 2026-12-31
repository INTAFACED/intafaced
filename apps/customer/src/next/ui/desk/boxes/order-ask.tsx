// One order can be seen from several windows. Before a press takes it to another market out of somebody's sight, this asks.
import {
  createContext,
  useCallback,
  useContext,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ContextType,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { base, Shell, useShell } from '../core';
import { Window } from '../look';
import { useBench } from './Boxes';

type Desk = ContextType<typeof Shell>;
/** The desk as it is under the question: what goes through here moves the order at once. */
const Unasked = createContext<Desk | null>(null);
export function useUnasked(): Desk {
  const shell = useShell();
  return useContext(Unasked) ?? shell;
}
/** An order panel that follows the order's market, and the window it stands in. */
export interface OrderAt {
  readonly seat: string;
  readonly where: object;
}
interface Pending {
  readonly from: string;
  readonly to: string;
  readonly where: object;
  readonly by: unknown;
  readonly lead: string;
  readonly hint: string;
  readonly run: () => void;
}
interface Said {
  readonly lead: string;
  readonly hint: (from: string, to: string) => string;
}

/**
 * `where`: the window of what is pressed. `away`: it isn't the main one, so the order in the main one would change out of sight, and that is always asked.
 * From the main window it is asked only while an order somebody began stands in another one. `by`: what else must stay the same for the answer to count.
 */
export function useOrderAsk(where: object, away: Said | null, by: unknown = null) {
  const { orders } = useBench(),
    desk = useUnasked(),
    { market: main, drafts } = desk,
    [pending, request] = useState<Pending | null>(null);
  // A switch is only valid while the same sender and order are still in front.
  if (pending && (pending.where !== where || pending.by !== by || pending.from !== main)) request(null);
  const now = useRef({ away, by });
  now.current = { away, by };
  const ask = useCallback(
    (to: string, run: () => void) => {
      const began = () => [...orders].some((one) => one.where !== where && drafts?.read(main, one.seat));
      if (to === main || (!now.current.away && !began())) {
        run();
        return;
      }
      const { lead, hint } = now.current.away ?? {
        lead: `You began an order for ${base(main)} in another window.`,
        hint: () => `What you typed for ${base(main)} is kept, and is there again when you return to it.`,
      };
      request({ from: main, to, where, by: now.current.by, lead, hint: hint(main, to), run });
    },
    [orders, where, main, drafts],
  );
  const asks = useMemo(
    () => ({
      go: ((page, to, part) => {
        if (page === 'desk' && to) ask(to, () => desk.go(page, to, part));
        else desk.go(page, to, part);
      }) satisfies Desk['go'],
      // An example or an order prepared for another market turns the desk to it as well.
      prepare: ((intent) => ask(intent.market, () => desk.prepare(intent))) satisfies Desk['prepare'],
      ...(desk.choose && {
        choose: ((from, to) => ask(to, () => desk.choose?.(from, to))) satisfies NonNullable<Desk['choose']>,
      }),
      ...(desk.recompare && {
        recompare: (() => ask(desk.compared?.before ?? main, () => desk.recompare?.())) satisfies NonNullable<Desk['recompare']>,
      }),
    }),
    [ask, desk, main],
  );
  const question = pending && (
    <Window title="Change the order market?" close={() => request(null)}>
      <p className="statement">
        {pending.lead} Group 1 will switch from {pending.from} to {pending.to} in every linked window.
      </p>
      <p>{pending.hint}</p>
      <button type="button" data-start onClick={() => request(null)}>
        Keep {pending.from} <kbd>Esc</kbd>
      </button>
      <button
        type="button"
        className="primary"
        onClick={() => {
          request(null);
          pending.run();
        }}
      >
        Change order to {pending.to}
      </button>
    </Window>
  );
  return { ask, asks, question };
}
/** What the desk's own keys go through: they are heard outside of everything that is drawn here. */
export type KeysAsk = RefObject<Pick<Desk, 'go' | 'recompare'> | null>;
/** The desk in front. While a trade is played back, the one of now lies hidden behind it, and a question there would be seen by nobody. */
const front = () => [...document.querySelectorAll('.summit')].find((one) => one.getClientRects().length) ?? document.body;
/** Around everything in the main window, also what stands outside the panels, such as Search. */
export function MainAsks({ children, keys }: { children: ReactNode; keys?: KeysAsk | undefined }) {
  const bench = useBench(),
    shell = useShell(),
    { asks, question } = useOrderAsk(bench, null),
    asked = useMemo<Desk>(() => ({ ...shell, ...asks }), [shell, asks]);
  useImperativeHandle(keys, () => asks, [asks]);
  return (
    <Unasked.Provider value={shell}>
      <Shell.Provider value={asked}>{children}</Shell.Provider>
      {question && createPortal(question, front())}
    </Unasked.Provider>
  );
}
