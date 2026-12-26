/** What every box of the desk may know while it stands in a recorded hour. Null: it stands at now. */
import { createContext, useContext } from 'react';
import type { Dec, Plug, Time } from '../../../plug';
import type {
  ReplayDecision,
  ReplayFrom,
  ReplayFutureOutcome,
  ReplayHeld,
  ReplayPart,
  ReplayRunResult,
  ReplayScenarioPublic,
} from '../../../plug/replay';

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
  /** What holding on came to in this very hour. Null: nobody may know it before they decide, or nobody worked it out. */
  readonly held: ReplayHeld | null;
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
  /** Their account is read, and its desk is being drawn behind this one. */
  readonly opens: boolean;
  /** The page that says where every dollar went. */
  dollars(): void;
  /** The stop that stands in the choice, once somebody named one: by hand, or by pressing a price. */
  readonly stop: Dec | null;
  askStop(price: Dec): void;
  /** Their hand is on that choice: the chart shows where the stop would stand. */
  readonly weighs: boolean;
  weigh(on: boolean): void;
  back(): void;
  /** Back to the account they look at, with the question about today on its chart. Undefined: none is looked at. */
  readonly today: (() => void) | undefined;
  /** The ten minutes of an account are looked for before anybody asks. */
  ahead(from: ReplayFrom): void;
  /** The desk of now. Only to read a public account with, and to know whether somebody is signed in. */
  readonly live: Plug;
}
/** The recorded hours this desk can turn to. Null: it has none. */
export const HoursContext = createContext<ReplayPart | null>(null);
export const RecordedContext = createContext<RecordedDesk | null>(null);
/** They asked for their own account in the recorded hour: its desk opens on the trade that says the most, whatever stood there before. */
let brings = false;
export const bringsAccount = (): boolean => brings;
export const bringAccount = (on: boolean): void => void (brings = on);
/** They were told about the trade that says the most, or asked for another account: its desk goes to that trade once the panel stands there. */
let first = false;
export const goesFirst = (): boolean => first;
export const goFirst = (on: boolean): void => void (first = on);
export const useRecorded = (): RecordedDesk | null => useContext(RecordedContext);
