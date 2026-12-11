import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const roots = [here, path.resolve(here, '../../../../packages/venue-sim/src')];

const sources = roots.flatMap((root) =>
  readdirSync(root)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .map((f) => ({ file: path.join(root, f), text: readFileSync(path.join(root, f), 'utf8') })),
);

const imports = (text: string) =>
  [
    ...text
      .replace(/\b(?:import|export)\s+type\s+(?:\{[^}]*\}|[\w*\s,]+)\s+from\s+['"][^'"]+['"]/g, '')
      .matchAll(/\bfrom\s+['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g),
  ].map((m) => m[1] ?? m[2]!);

const LEDGER_ALLOWED = new Set(['@intafaced/ledger-client/money']);
const POSTS = [/ledger-client/, /\/ledger\b/, /events?(\.js)?$/, /nats/, /outbox/];

const FIX =
  'A venue door or TEST venue file imports something that can post to the ledger or publish an event (J-wallet-09: the venue paths post nothing). ' +
  'Edit the file named before the arrow: move the posting code to its own folder outside services/svc-trade/src/venue/ and packages/venue-sim/src/ ' +
  '(as src/builder-fee/ does), or import only the type (`import type`) or `@intafaced/ledger-client/money`. Do not widen this test.';
const MOVED =
  'A guarded venue file was renamed or moved out of services/svc-trade/src/venue/ or packages/venue-sim/src/: keep it there, or add its new folder to `roots` above so it stays guarded.';

describe('the venue door and the TEST venue post nothing to the ledger (J-wallet-09)', () => {
  it('reads every source it guards', () => {
    expect(
      sources.map((s) => path.basename(s.file)),
      MOVED,
    ).toEqual(
      expect.arrayContaining(['user-venue-door.ts', 'user-venue-rest.ts', 'http-user-venue.ts', 'simulator.ts', 'chain-deposits.ts']),
    );
  });

  it('imports no ledger client, recipe or event bus: only the Amount type and its pure helpers', () => {
    const reached = sources.flatMap((s) =>
      imports(s.text)
        .filter((m) => !m.startsWith('node:') && !LEDGER_ALLOWED.has(m) && POSTS.some((re) => re.test(m)))
        .map((m) => `${path.basename(s.file)} → ${m}`),
    );
    expect(reached, FIX).toEqual([]);
  });

  it('a planted ledger import is caught (the guard is not blind)', () => {
    const planted = `import { postEntries } from '@intafaced/ledger-client';\nimport { publish } from '../events.js';`;
    expect(imports(planted).filter((m) => !LEDGER_ALLOWED.has(m) && POSTS.some((re) => re.test(m)))).toEqual([
      '@intafaced/ledger-client',
      '../events.js',
    ]);
  });

  it('a type-only import of the event bus reaches nothing; a value import of it is caught', () => {
    expect(imports(`import type { EventBus } from '@intafaced/events';`)).toEqual([]);
    expect(imports(`import { type EventBus, publish } from '@intafaced/events';`)).toEqual(['@intafaced/events']);
    expect(imports(`import { createBus } from '@intafaced/events';`)).toEqual(['@intafaced/events']);
  });
});
