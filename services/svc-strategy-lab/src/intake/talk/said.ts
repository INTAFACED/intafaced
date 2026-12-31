import type { Interval, Rules, Settings } from '@intafaced/strategy-lab-contract';

/** What an idea in everyday words says. */
export interface Said {
  readonly rules: Rules;
  readonly settings: Settings;
  /** What the test begins with, in dollars, where they named it. */
  readonly startMoney?: string;
  readonly notes: readonly string[];
  /** The stop is a line on the chart. Between two closes there has to be one in percent as well. */
  readonly lacksFurthest: boolean;
  /** The candles it was read on. The settings name them only where the person did. */
  readonly assumed?: Interval;
}
export const HUNDRED_PERCENT = '100';
