import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
// @ts-expect-error -- a plain .mjs script without types; WAITING maps a screen id to what it waits for.
import { WAITING } from '../../../tooling/shape/feature-folders.mjs';

// A feature lives in one folder with one entry (docs/agents/shape.md, rule 2): every file of the app is in a feature under
// features/, the shell (app/), the data layer (data/) or the shared parts (shared/). A screen is a feature's `screen/`
// folder (features/<id>/screen/index.tsx). Only the screens tooling/shape/feature-folders.mjs lists as WAITING, each with
// what it waits for, are still in screens/<id>/, and that list only shrinks.
const root = fileURLToPath(new URL('.', import.meta.url));
const HOMES = ['features', 'app', 'data', 'shared'];

function outside(): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || HOMES.includes(entry.name)) continue;
    if (entry.name !== 'screens') {
      found.push(`${entry.name}/`);
      continue;
    }
    for (const screen of readdirSync(`${root}screens`, { withFileTypes: true }))
      if (!screen.isDirectory() || !Object.hasOwn(WAITING as object, screen.name))
        found.push(`screens/${screen.name}${screen.isDirectory() ? '/' : ''}`);
  }
  return found.sort();
}

describe('customer source folders', () => {
  it('keeps every file in a feature, the shell, the data layer or the shared parts (a screen: features/<id>/screen/)', () => {
    expect(
      outside(),
      'move these into src/features/<area>/ (a screen into src/features/<id>/screen/; tooling/shape/feature-folders.mjs moves a screen folder and rewrites its imports)',
    ).toEqual([]);
  });
});
