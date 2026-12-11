import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';








describe('greeks adapter — this package is not a Black-Scholes engine', () => {
  it('TypeScript sources do not implement d1/d2 or a normal CDF', () => {
    const dir = dirname(fileURLToPath(import.meta.url));
    const files = readdirSync(dir).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'));
    const joined = files.map((name) => readFileSync(join(dir, name), 'utf8')).join('\n');
    expect(joined).not.toMatch(/\bd1\b/);
    expect(joined).not.toMatch(/\bd2\b/);
    expect(joined).not.toMatch(/erf\s*\(/);
    expect(joined).not.toMatch(/normalCdf|normCdf|cumulativeNormal/i);
    expect(joined).not.toMatch(/Black-Scholes|blackScholes/i);
  });
});
