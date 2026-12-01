import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import WAITING from '../../../tooling/shape/waiting-screens.json';

// A feature lives in one folder with one entry (docs/agents/shape.md, rule 2): every file of the app is in a feature under
// features/, the shell (app/), the data layer (data/) or the shared parts (shared/). A screen is a feature's `screen/`
// folder (features/<id>/screen/index.tsx). Only the screens tooling/shape/waiting-screens.json lists, each with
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
      if (!screen.isDirectory() || !Object.hasOwn(WAITING, screen.name))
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

// A feature's entry only re-exports: `export { … } from './…'`, `export type { … } from './…'`, or a lazy loader
// `export const loadX = () => import('./…')…;`. The build counts on it (vite.config.ts, FEATURE_ENTRY): it treats an
// entry as free of side effects, so a page importing one name through it loads only that name's file. Code of its own
// in an entry (a call, a side-effect import, a value) would be dropped from pages that read nothing from it.
const ENTRY_LINE =
  /^export\s+(?:type\s+)?\{[^}]*\}\s*from\s*'[^']+';|^export const \w+ = \(\) =>\s*import\('[^']+'\)(?:\.then\(\([^)]*\) => [\w.]+\))?;/gmu;

function entryCode(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//gu, '')
    .replace(/^\s*\/\/.*$/gmu, '')
    .replace(ENTRY_LINE, '')
    .trim();
}

describe('feature entries', () => {
  const features = readdirSync(`${root}features`, { withFileTypes: true }).filter((entry) => entry.isDirectory());
  it('names each entry index.ts', () => {
    const others = features.flatMap((feature) =>
      readdirSync(`${root}features/${feature.name}`)
        .filter((file) => /^index\.(?!ts$)/u.test(file))
        .map((file) => `features/${feature.name}/${file}`),
    );
    expect(others, 'rename the entry to index.ts: the build treats only index.ts as an entry (vite.config.ts, FEATURE_ENTRY)').toEqual([]);
  });
  it.each(features.map((feature) => feature.name).filter((name) => readdirSync(`${root}features/${name}`).includes('index.ts')))(
    'features/%s/index.ts only re-exports',
    (name) => {
      expect(
        entryCode(readFileSync(`${root}features/${name}/index.ts`, 'utf8')),
        'an entry holds only `export { … } from`, `export type { … } from` or `export const loadX = () => import(…)`: move this code into a file of the feature and re-export it',
      ).toBe('');
    },
  );
});
