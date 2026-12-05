import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// The daily live run (.github/workflows/hl-venue-daily.yml) rewrites every `recordings/*-hl-venue.json` from the test
// network, so a test that pins one day's answers there breaks the next day's pull request. A unit test reads a frozen copy
// beside them, `recordings/frozen-<date>-<journey>.json`, which no run rewrites; only the journeys replay the daily files.
// A recordings path built from a run's name (`${run}.json`) is a daily file too: map each run to its frozen copy by name.

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const DAILY = /(?:[\w-]|\$\{\w+\})+-hl-venue\.json|recordings(?:\/|['"`],\s*`)\$\{\w+\}\.json/;

function testFiles(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) testFiles(full, out);
    else if (/\.(?:test|testkit)\.(?:ts|tsx|mts|mjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

describe("the daily run's recordings", () => {
  it('no unit test reads them: each reads a frozen-<date> copy', () => {
    const readers = ['apps', 'packages', 'services']
      .flatMap((top) => testFiles(path.join(ROOT, top)))
      .filter((file) => file !== fileURLToPath(import.meta.url))
      .filter((file) => DAILY.test(fs.readFileSync(file, 'utf8')))
      .map((file) => path.relative(ROOT, file));
    expect(readers).toEqual([]);
  });

  it('finds a daily file named from a run, however its name is built', () => {
    for (const read of [
      "'J-derivatives-03-hl-venue.json'",
      '`${name}-hl-venue.json`',
      '`J-${id}-hl-venue.json`',
      "join('recordings', `${run}.json`)",
    ])
      expect(DAILY.test(read), read).toBe(true);
    expect(DAILY.test("'frozen-2026-12-04-J-derivatives-03.json'")).toBe(false);
  });
});
