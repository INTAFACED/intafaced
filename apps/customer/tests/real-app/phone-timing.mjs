import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readdirSync } from 'node:fs';

const here = dirname(fileURLToPath(import.meta.url));
const sources = new Set(readdirSync(here).filter((s) => /^[a-z0-9-]+(?:\.pw)?\.mjs$/.test(s)));
const walks = new Map([
  ['next-phone-recovery-venue.pw.mjs', 'recovery'],
  ['next-phone-venue.pw.mjs', 'phone'],
]);

// Scratch measurement only. Never format an API call, assertion, error, or test title.
export default class Timing {
  printsToStdio() {
    return true;
  }

  onTestEnd(test, result) {
    const walk = walks.get(basename(test.location.file));
    if (!walk || dirname(test.location.file) !== here) return;
    const rows = [];
    const visit = (step) => {
      const { location, category, duration } = step;
      if (
        (category === 'pw:api' || category === 'expect') &&
        location &&
        dirname(location.file) === here &&
        sources.has(basename(location.file)) &&
        Number.isSafeInteger(location.line) &&
        Number.isSafeInteger(duration) &&
        duration >= 0
      ) {
        rows.push({ category, source: basename(location.file), line: location.line, start: step.startTime.getTime(), duration });
        return; // A poll includes its nested reads.
      }
      step.steps.forEach(visit);
    };
    result.steps.forEach(visit);
    let end = 0;
    // Attribute overlapping time only once, to the earlier action.
    for (const { category, source, line, start, duration } of rows.sort((a, b) => a.start - b.start || b.duration - a.duration)) {
      const elapsed = Math.max(0, start + duration - Math.max(start, end));
      end = Math.max(end, start + duration);
      if (Number.isSafeInteger(elapsed)) process.stdout.write(`${walk}.${category} ${source} ${line} ${elapsed}\n`);
    }
  }
}
