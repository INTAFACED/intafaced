// Temporary: writes when each vitest test ran. Never merged.
import { appendFileSync } from 'node:fs';
export default class {
  onTestCaseResult(t) {
    const d = t.diagnostic?.();
    if (d)
      appendFileSync(
        '/tmp/pm-hits/times.tsv',
        [Math.floor(d.startTime), Math.ceil(d.startTime + d.duration), t.module.moduleId, t.fullName].join('\t') + '\n',
      );
  }
}
