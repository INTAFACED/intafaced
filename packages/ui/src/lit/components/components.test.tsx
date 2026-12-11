import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = fileURLToPath(new URL('.', import.meta.url));


describe('components', () => {

  it('a scrolling tab row fades into the panel it sits in, never the page (#12841)', () => {
    const templates = readFileSync(join(here, '../templates/templates.css'), 'utf8');
    const fades = templates.match(/\.lt-tabs::after \{[^}]*\}/g) ?? [];
    expect(fades).toHaveLength(2);
    for (const fade of fades) expect(fade).toContain('transparent, var(--lt-ground, var(--lit-page))');
    for (const panel of ['lt-region', 'lt-panel'])
      expect(templates).toMatch(
        new RegExp(`\\n\\.${panel} \\{[^}]*--lt-ground: var\\(--lit-solid-bg\\);\\s*background: var\\(--lt-ground\\);`),
      );
  });






});

