/**
 * Home can read one public snapshot before the copy is ready. Only the confirmed practice account can ever open a review.
 * This is all of it that every visit loads: what shows such an account (`book.tsx`, with its charts for both devices) comes only once there is one.
 */
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, type ComponentType, type ReactNode } from 'react';
import type { Plug } from '../../plug.ts';
import { feesSay } from '../../base/at-price.ts';
import { usePart } from '../../base/use-live.ts';
import { HouseIs, seenOf, useKnown, usePlug, type House } from '../columns/kit.tsx';
import { later, Waits } from '../columns/later.tsx';
import { useAt } from '../columns/times.tsx';
import type { Open } from '../phone/opens.ts';
import type { Read } from './book.tsx';
import type { First } from './entry.ts';
import { isOwn } from './own.ts';
import { Scenario, useQuestion, useScenario } from './scenario.tsx';
// The sheet stays with the page: one that comes later would win over the page's own.
import './before.css';

const ANY = () => true;
type ReadingProps = { first: First; source: Plug; children: ReactNode; onChoose: (() => void) | undefined };
export const Reading = later<ReadingProps>(() => import('./book.tsx').then((m) => m.Reading));

/** What `book.tsx` draws of the account that is read. */
export interface Parts {
  readonly Around: ComponentType<{ children: ReactNode }>;
  readonly ReadLine: ComponentType<{ phone?: boolean }>;
  readonly Finding: ComponentType<{ phone?: boolean }>;
  readonly CostliestTenMinutes: ComponentType<{ past?: boolean }>;
  readonly Tonight: ComponentType;
}
/** `enter`: opens the door over this page. */
export const ReadingIs = createContext<
  | (Read & {
      enter(part?: string): void;
      /** Null where the house has no such room. */
      replay: (() => void) | null;
      /** The house around the account that is read. */
      around: { house: House; opens: Open };
      parts: Parts;
    })
  | null
>(null);
export const useReading = () => useContext(ReadingIs);
/** What stands beside the sum of the open positions, of now or at the prices that were asked about. */
export function SumFees() {
  const scenario = useScenario(),
    reading = useReading(),
    scrubbed = useAt((t) => (t.at.is === 'if' ? feesSay(t.ahead?.fees) : null)),
    asked = scenario ? scenario.result?.answer.fees : reading?.project ? reading.answer?.fees : undefined;
  return <span className="dim">{(scenario || reading?.project ? null : scrubbed) ?? feesSay(asked)}</span>;
}
/** When the account that stands here was copied, also once the reading was closed and Home is their ordinary one. Null: it is no copy, or only read. */
export function useCopiedAt(): number | null {
  const { copy } = usePlug(),
    reading = useReading(),
    now = useKnown(copy?.seen ?? copy?.now);
  return reading ? reading.copiedAt : now?.at === 'copied' ? now.made.copied : null;
}

/** The copy whose own figures were on the page. A late refresh, or a walk to another room and back, must never take us back to the public snapshot. */
const confirmed = new WeakMap<Plug, number>();

export function FirstHome({ first, children, onChoose }: { first: First; children: ReactNode; onChoose?: (() => void) | undefined }) {
  const plug = usePlug();
  const state = first.now;
  const stamp = state?.at === 'copied' ? state.made.copied : null;
  const account = usePart(seenOf(plug).account, ANY),
    trades = usePart(plug.positions, ANY);
  const own = first.copied || (stamp !== null && isOwn(stamp, performance.timeOrigin, account, trades));
  const live = own || (stamp !== null && confirmed.get(plug) === stamp);
  useEffect(() => {
    if (live && stamp !== null) confirmed.set(plug, stamp);
  }, [live, stamp, plug]);
  const found = state?.at === 'read' || (state?.at === 'copied' && !live) ? state.found : null;
  const read = useMemo(() => (found ? first.copy?.view(plug, found) : null), [plug, found, first.copy]);
  const line = useContext(HouseIs).times?.line;
  const ask = useQuestion(line);
  const source = first.active ? (read ?? (live ? plug : null)) : plug;
  // The search line asks about what stands on this page, also while that is somebody else's account.
  useLayoutEffect(() => {
    if (!line) return;
    line.shows = source;
    return () => {
      line.shows = null;
    };
  }, [line, source]);
  const book = Reading.useWay(first.active),
    Book = book.is;
  // Once an account is being read, what shows it is fetched beside the answer. Nobody waits for it after that.
  const soon = state?.at === 'reading' || state?.at === 'read';
  useEffect(() => {
    if (soon) Reading.near();
  }, [soon]);
  const home = (
    <button type="button" className="ft-link" onClick={first.leave}>
      Home
    </button>
  );
  if (!source)
    return (
      <div className="ft-first">
        <p role="status">Reading your account…</p>
        {home}
      </div>
    );
  if (first.active && !Book)
    return (
      <div className="ft-first ft-opening">
        <Waits way={book} />
        {book.failed ? home : null}
      </div>
    );
  return (
    <Scenario plug={source} ask={ask} back={() => line?.now()}>
      {first.active && Book ? (
        <Book first={first} source={source} onChoose={onChoose}>
          {children}
        </Book>
      ) : (
        children
      )}
    </Scenario>
  );
}
