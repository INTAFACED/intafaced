import { rmSync } from 'node:fs';

const made = [];

export function removedAtExit(dir) {
  if (made.length === 0)
    process.on('exit', () => {
      for (const d of made) rmSync(d, { recursive: true, force: true, maxRetries: 3 });
    });
  made.push(dir);
  return dir;
}
