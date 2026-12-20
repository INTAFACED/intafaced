import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { findFloatViolations } from '../../../../data/money-paths.test';
import { fileURLToPath } from 'node:url';

describe('no float in the desk', () => {
  it('no desk source file converts a money value to a float', () => {
    const here = fileURLToPath(new URL('.', import.meta.url));
    const files = readdirSync(here).filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name));
    expect(files.length).toBeGreaterThan(10);
    const offenders = files
      .map((name) => [name, findFloatViolations(readFileSync(join(here, name), 'utf8'))] as const)
      .filter(([, hits]) => hits.length > 0);
    expect(offenders).toEqual([]);
  });
});
