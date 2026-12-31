/** What every box of the desk may know while it stands in a recorded hour. Null: it stands at now. */
import { createContext, useContext, type ComponentType } from 'react';
import type { Dec, Market } from '../../../plug';
import type { ReplayDecision, ReplayScenarioPublic } from '../../../plug/replay';

export interface RecordedDesk {
  readonly scenario: ReplayScenarioPublic;
  /** Runs the ten minutes with this decision. Null is a decision too: doing nothing. */
  decide(decision: ReplayDecision): Promise<{ readonly ok: true } | { readonly ok: false; readonly words: string }>;
  /** The ten minutes are being worked out. */
  readonly running: boolean;
  /** The stop that stands in the choice, once somebody named one: by hand, or by pressing a price. */
  readonly stop: Dec | null;
  askStop(price: Dec): void;
  back(): void;
  /** What stands on this desk alone. It comes with the hour, so whoever draws one of them never waits and the desk of now never loads it. */
  readonly Bar: ComponentType<{ now: RecordedDesk }>;
  readonly Decide: ComponentType;
  readonly Rungs: ComponentType<{ m: Market }>;
}
export const RecordedContext = createContext<RecordedDesk | null>(null);
export const useRecorded = (): RecordedDesk | null => useContext(RecordedContext);
