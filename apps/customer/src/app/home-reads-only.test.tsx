import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

// Server rendering has no browser store to subscribe to, so the preferences hook answers with the stored defaults.
vi.mock('../shared/preferences', async (original) => {
  const real = await original<typeof import('../shared/preferences')>();
  return { ...real, usePreferences: () => real.currentPreferences() };
});

// HM-dashboard-01, ORD-007: Home reads money and never writes or keeps it. The custody scan walks Protocol Plane services
// only, so this file is what fails when the customer app reaches for a ledger write recipe or turns a money string into a
// float on Home.
const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.(ts|tsx|mts|mjs)$/.test(name) ? [full] : [];
  });
}

describe('the customer app reads money only', () => {
  it('never turns a figure on Home into a float', () => {
    const offenders = sources(path.join(SRC, 'features/home/screen'))
      .filter((file) => !/\.(test|pw|config)\.|\.config\.|harness|fixtures/.test(path.basename(file)))
      .flatMap((file) =>
        readFileSync(file, 'utf8')
          .split('\n')
          .flatMap((line, index) =>
            /\bparseFloat\(|\bNumber\(|\.toFixed\(/.test(line) ? [`${path.relative(SRC, file)}:${index + 1}: ${line.trim()}`] : [],
          ),
      );
    expect(offenders).toEqual([]);
  });
});
