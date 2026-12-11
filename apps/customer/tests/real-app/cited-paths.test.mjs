import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

// A journey file that names a service's file as its reason (a step's BLOCKED text, a figure's source) names one that
// exists, so a reader following the failure finds it. Every `services/svc-*/…` or `crates/svc-*/…` path written in a
// real-app file resolves from the repo root.
const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../../../..');
const CITED = /\b(?:services|crates)\/svc-[\w-]+\/[\w./-]*[\w-]\.(?:ts|tsx|rs|md|mjs|json|sql)\b/g;

/** Each cited service path in `text` that does not resolve under `root`. */
export function missingCitations(text, root = ROOT) {
  return [...new Set(text.match(CITED) ?? [])].filter((path) => !existsSync(join(root, path)));
}

describe('real-app files cite service paths that exist', () => {
  it('refuses a cited path that is gone (planted: the deleted TypeScript svc-agents README)', () => {
    const planted = "const V2 = 'services/svc-agents/README.md: v2 agents'; // see crates/svc-agents/README.md";
    expect(missingCitations(planted)).toEqual(['services/svc-agents/README.md']);
  });

  it('every real-app file names only service paths that resolve', () => {
    const gone = readdirSync(HERE)
      .filter((name) => name.endsWith('.mjs') && name !== 'cited-paths.test.mjs')
      .flatMap((name) => missingCitations(readFileSync(join(HERE, name), 'utf8')).map((path) => `${name}: ${path}`));
    expect(gone).toEqual([]);
  });
});
