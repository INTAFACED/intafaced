import { beforeAll, vi } from 'vitest';
import * as run from './replay/run.js';
import * as recorded from './replay/scenarios.js';

/**
 * Every venue draws the same recorded scenarios when it starts, each on a database of its own in memory. A test file that looks at none of them
 * calls this once at its top: they are then drawn by the real code once, and every venue it opens gets those. Any other scenario is drawn as always.
 */
export function recordedOnce(): void {
  beforeAll(() => {
    const draw = run.buildPublicScenario;
    const views = new Map(recorded.buildRecordedScenarios().map((scenario) => [scenario, draw(scenario)]));
    const scenarios = vi.spyOn(recorded, 'buildRecordedScenarios').mockReturnValue([...views.keys()]);
    const drawn = vi.spyOn(run, 'buildPublicScenario').mockImplementation((scenario) => views.get(scenario) ?? draw(scenario));
    // The files of this package share their modules, so the next one gets the real code back.
    return () => {
      scenarios.mockRestore();
      drawn.mockRestore();
    };
  });
}
