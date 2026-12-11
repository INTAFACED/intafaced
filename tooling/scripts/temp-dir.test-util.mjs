// A test's temp folder, removed when the test process exits, passing or failing (#14832). The box's hourly tmp prune
// keeps a git folder with no remote for good, so a fixture left in TMPDIR stays forever.
import { rmSync } from 'node:fs';

const made = [];

/** `dir`, removed with everything in it when this process exits: `removedAtExit(mkdtempSync(join(tmpdir(), 'x-')))`. */
export function removedAtExit(dir) {
  if (made.length === 0)
    process.on('exit', () => {
      for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 3 });
    });
  made.push(dir);
  return dir;
}
