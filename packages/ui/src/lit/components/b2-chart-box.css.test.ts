import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const css = readFileSync(fileURLToPath(new URL('../templates/templates.css', import.meta.url)), 'utf8');
const rule = (selector: string) => {
  const found = new RegExp(`(?:^|\\n)${selector.replace('.', '\\.')}\\s*\\{([^}]*)\\}`).exec(css);
  if (!found) throw new Error(`${selector} is not in templates.css`);
  return found[1]!;
};

describe('ChartCanvas', () => {
  it('clips the drawing to its box without rounding the corners', () => {
    expect(rule('.lt-chart-canvas')).toMatch(/overflow:\s*hidden/);
    expect(rule('.lt-chart-canvas')).not.toMatch(/border-radius|clip-path|mask/);
  });
});
