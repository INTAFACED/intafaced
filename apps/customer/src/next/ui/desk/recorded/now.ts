/** What every box of the desk may know while it stands in a recorded hour. Null: it stands at now. */
import { createContext, useContext } from 'react';
import type { Dec, Plug, Time } from '../../../plug';
import type { ReplayDecision, ReplayFutureOutcome, ReplayRunResult, ReplayScenarioPublic } from '../../../plug/replay';

/** The ten minutes with what somebody decided, as far as they have come. */
export interface Run {
  readonly result: ReplayRunResult;
  readonly decision: ReplayDecision;
  /** What stands on the desk, and what it is held against. */
  readonly mine: ReplayFutureOutcome;
  readonly other: ReplayFutureOutcome;
  /** The moment the whole desk stands at: one of the run's own. */
  readonly at: number;
  readonly over: boolean;
}
export interface RecordedDesk {
  readonly scenario: ReplayScenarioPublic;
  /** The recorded time the desk shows now. */
  readonly time: Time;
  /** Runs the ten minutes with this decision. Null is a decision too: doing nothing. */
  decide(decision: ReplayDecision): Promise<{ readonly ok: true } | { readonly ok: false; readonly words: string }>;
  /** The ten minutes are being worked out. */
  readonly running: boolean;
  /** Null: nothing is decided yet. */
  readonly run: Run | null;
  /** To the end of the ten minutes at once. */
  skip(): void;
  /** The same minute once more, with everything open again. */
  again(): void;
  /** The page that says where every dollar went. */
  dollars(): void;
  /** The stop that stands in the choice, once somebody named one: by hand, or by pressing a price. */
  readonly stop: Dec | null;
  askStop(price: Dec): void;
  back(): void;
  /** The desk of now. Only to read a public account with, and to know whether somebody is signed in. */
  readonly live: Plug;
}
export const RecordedContext = createContext<RecordedDesk | null>(null);
export const useRecorded = (): RecordedDesk | null => useContext(RecordedContext);
