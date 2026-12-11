import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));





const SOURCES = ['events.ts', 'market-halt-notice.ts', 'alerts/service.ts'];

function emittedHrefs(file: string): string[] {
  const source = readFileSync(join(here, file), 'utf8');
  const out: string[] = [];
  for (const match of source.matchAll(/\bhref:\s*(`[^`]*`|'[^']*')/g)) {
    const raw = match[1]!.slice(1, -1);
    out.push(raw.replace(/\$\{[^}]*\}/g, ':id'));
  }
  return out;
}

describe('emitted href targets', () => {
  for (const file of SOURCES) {
  }

  it('no emitter still targets a path that is not a room', () => {
    const all = SOURCES.flatMap(emittedHrefs);
    for (const dead of [
      '/p2p/trades/:id',
      '/settings/verification',
      '/profile/rank',
      '/token/stakes/:id',
      '/trade/futures/positions/:id',
    ]) {
      expect(all).not.toContain(dead);
    }
  });
});
