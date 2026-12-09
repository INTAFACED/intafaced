import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CSS_VARS } from './tokens.js';

const css = readFileSync(fileURLToPath(new URL('./tokens.css', import.meta.url)), 'utf8');

/** Trailing zeros in rgba() components (`0.5` vs `0.50`) are the same colour. */
const canonicalRgbaNumber = (raw: string) => {
  const n = Number(raw.trim());
  return Number.isFinite(n) ? String(n) : raw.trim();
};

/** Normalise for comparison: CSS is written lowercase, TS uses uppercase hex. */
const normalise = (v: string) =>
  v
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/rgba?\(([^)]+)\)/g, (match, inner: string) => {
      const fn = match.slice(0, match.indexOf('('));
      return `${fn}(${inner.split(',').map(canonicalRgbaNumber).join(', ')})`;
    });

describe('tokens.ts and tokens.css cannot drift', () => {
  it.each(Object.entries(CSS_VARS))('emits %s with the value from tokens.ts', (name, value) => {
    const declaration = new RegExp(`${name}\\s*:\\s*([^;]+);`).exec(css);
    expect(declaration, `${name} is missing from tokens.css`).not.toBeNull();
    expect(normalise(declaration![1]!)).toBe(normalise(value));
  });
});
